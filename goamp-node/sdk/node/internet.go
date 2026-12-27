package node

import (
	"cmp"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ipfs/go-cid"
	"github.com/libp2p/go-libp2p"
	dht "github.com/libp2p/go-libp2p-kad-dht"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/p2p/host/autorelay"
	"github.com/libp2p/go-libp2p/p2p/net/connmgr"
	ma "github.com/multiformats/go-multiaddr"
	manet "github.com/multiformats/go-multiaddr/net"
	mh "github.com/multiformats/go-multihash"
)

// ErrRelayOnly: the peer is there, but only through somebody else's computer,
// which is not for music.
var ErrRelayOnly = errors.New("relay_only")

const (
	// directTime is how long a relayed peer may take to become a direct one.
	directTime = 30 * time.Second
	// provideTime is for one record in the public table.
	provideTime = time.Minute
	provideJobs = 8
	// moveEvery keeps a computer whose addresses jump from telling them all day.
	moveEvery      = 10 * time.Minute
	savePeersEvery = 10 * time.Minute
)

// NewInternet creates the half of the node that meets peers over the internet,
// through the public IPFS table and without a server of ours. It has a port of
// its own: whoever comes to it is a stranger, whatever the address looks like.
//
// It only asks the table and serves tracks once sharing is on. Tastes and the
// catalog stay in the local network.
func NewInternet(cfg Config) (*P2PNode, error) {
	n := &P2PNode{cfg: cfg, internet: true, shared: make(chan struct{}, 1)}
	n.private.Store(true)
	cm, err := connmgr.NewConnManager(32, 64)
	if err != nil {
		return nil, err
	}
	build := func(listen []string) error {
		opts := []libp2p.Option{
			libp2p.ListenAddrStrings(listen...),
			libp2p.ConnectionManager(cm),
			libp2p.ConnectionGater(gater{allow: n.mayDial}),
			libp2p.NATPortMap(),
			libp2p.EnableHolePunching(),
			libp2p.EnableAutoRelayWithPeerSource(n.relays,
				autorelay.WithMinInterval(10*time.Second), autorelay.WithBootDelay(5*time.Second)),
			libp2p.AddrsFactory(n.told),
		}
		if cfg.PrivKey != nil {
			opts = append(opts, libp2p.Identity(cfg.PrivKey))
		}
		var err error
		n.host, err = libp2p.New(opts...)
		return err
	}
	if cfg.ListenAddr != "" {
		err = build([]string{cfg.ListenAddr})
	} else if err = build(listenOn(keptPort(cfg.PortFile))); err != nil {
		err = build(listenOn(0))
	}
	if err != nil {
		cm.Close()
		return nil, err
	}
	return n, nil
}

func listenOn(port int) []string {
	return []string{
		fmt.Sprintf("/ip4/0.0.0.0/tcp/%d", port),
		fmt.Sprintf("/ip4/0.0.0.0/udp/%d/quic-v1", port),
		fmt.Sprintf("/ip6/::/tcp/%d", port),
		fmt.Sprintf("/ip6/::/udp/%d/quic-v1", port),
	}
}

// keptPort is the same after a restart, so that a router keeps its way in and
// others find the node where it was. 0 when it cannot be kept.
func keptPort(path string) int {
	if path == "" {
		return 0
	}
	if b, err := os.ReadFile(path); err == nil {
		if p, err := strconv.Atoi(strings.TrimSpace(string(b))); err == nil && p >= 1024 && p <= 65535 {
			return p
		}
	}
	l, err := net.Listen("tcp", ":0")
	if err != nil {
		return 0
	}
	p := l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	_ = os.WriteFile(path, []byte(strconv.Itoa(p)), 0o600)
	return p
}

func relayed(a ma.Multiaddr) bool {
	_, err := a.ValueForProtocol(ma.P_CIRCUIT)
	return err == nil
}

// told are the addresses others hear of: none of the home network.
func (n *P2PNode) told(as []ma.Multiaddr) []ma.Multiaddr {
	if n.cfg.anyAddr {
		return as
	}
	return publicOnly(as)
}

func publicOnly(as []ma.Multiaddr) []ma.Multiaddr {
	return slices.DeleteFunc(slices.Clone(as), func(a ma.Multiaddr) bool { return !manet.IsPublicAddr(a) })
}

// mayDial keeps strangers from sending this node to addresses in the home
// network.
func (n *P2PNode) mayDial(a ma.Multiaddr) bool {
	return n.cfg.anyAddr || manet.IsPublicAddr(a)
}

func (n *P2PNode) startInternet(ctx context.Context) error {
	entry := n.cfg.Entry
	if entry == nil {
		entry = dht.GetDefaultBootstrapPeerAddrInfos()
	}
	entry = append(loadPeers(n.cfg.PeersFile), entry...)
	opts := []dht.Option{dht.Mode(dht.ModeClient), dht.BootstrapPeers(entry...)}
	if !n.cfg.anyAddr {
		opts = append(opts, dht.QueryFilter(dht.PublicQueryFilter),
			dht.RoutingTableFilter(dht.PublicRoutingTableFilter), dht.AddressFilter(publicOnly))
	}
	kad, err := dht.New(ctx, n.host, opts...)
	if err != nil {
		return err
	}
	n.kadDHT = kad
	n.table.Store(kad)
	if n.cfg.Archive != nil {
		n.registerContentProtocol()
		go n.announceOnline(ctx)
	}
	go n.enter(ctx, entry)
	go n.rememberPeers(ctx)
	return nil
}

// enter meets the known peers, all at once: some of them are always gone.
func (n *P2PNode) enter(ctx context.Context, entry []peer.AddrInfo) {
	var wg sync.WaitGroup
	for _, p := range entry {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
			defer cancel()
			_ = n.host.Connect(ctx, p)
		})
	}
	wg.Wait()
	// Also comes back by itself after a time without the internet: the table
	// asks its entry points again while it is empty.
	_ = n.kadDHT.Bootstrap(ctx)
}

// relays are peers of the table to ask for a place: behind a router nobody
// finds this node otherwise.
func (n *P2PNode) relays(ctx context.Context, _ int) <-chan peer.AddrInfo {
	out := make(chan peer.AddrInfo)
	go func() {
		defer close(out)
		kad := n.table.Load()
		if kad == nil || kad.RoutingTable().Size() == 0 {
			return // asked again soon
		}
		key := make([]byte, 16)
		_, _ = rand.Read(key)
		ctx, cancel := context.WithTimeout(ctx, time.Minute)
		defer cancel()
		near, err := kad.GetClosestPeers(ctx, string(key))
		if err != nil {
			return
		}
		for _, id := range near {
			if as := n.host.Peerstore().Addrs(id); len(as) > 0 {
				select {
				case out <- peer.AddrInfo{ID: id, Addrs: as}:
				case <-ctx.Done():
					return
				}
			}
		}
	}()
	return out
}

func (n *P2PNode) rememberPeers(ctx context.Context) {
	if n.cfg.PeersFile == "" {
		return
	}
	wait := time.Minute
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
			wait = savePeersEvery
			n.savePeers()
		}
	}
}

// savePeers keeps the way into the network without the well-known entry
// points. An empty table says nothing and leaves the last list.
func (n *P2PNode) savePeers() {
	if n.cfg.PeersFile == "" || n.kadDHT == nil {
		return
	}
	var ps []peer.AddrInfo
	for _, id := range n.kadDHT.RoutingTable().ListPeers() {
		if as := n.told(n.host.Peerstore().Addrs(id)); len(as) > 0 {
			ps = append(ps, peer.AddrInfo{ID: id, Addrs: as})
		}
	}
	if len(ps) > 0 {
		_ = savePeers(n.cfg.PeersFile, ps)
	}
}

// announceOnline tells the public table what is shared: when sharing goes on,
// when the addresses change and before the records are forgotten.
func (n *P2PNode) announceOnline(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var where string
	var last, next time.Time
	for {
		select {
		case <-ctx.Done():
			return
		case <-n.shared:
			where, next = "", time.Time{}
			continue
		case <-tick.C:
		}
		now := addrsText(n.host.Addrs())
		// Without an address nobody could come, and the table refuses it.
		if n.private.Load() || now == "" || n.kadDHT.RoutingTable().Size() == 0 || time.Now().Before(next) {
			continue
		}
		if where != "" && now == where && time.Since(last) < announceEvery {
			continue
		}
		where, last, next = now, time.Now(), time.Now().Add(moveEvery)
		if !n.announceHeld(ctx) {
			where, next = "", time.Now().Add(provideTime)
		}
	}
}

func addrsText(as []ma.Multiaddr) string {
	texts := make([]string, len(as))
	for i, a := range as {
		texts[i] = a.String()
	}
	slices.Sort(texts)
	return strings.Join(texts, " ")
}

// announceHeld is false when no record at all was taken.
func (n *P2PNode) announceHeld(ctx context.Context) bool {
	held, ok := n.cfg.Archive.(interface{ Hashes() [][]byte })
	if !ok {
		return true
	}
	sums := held.Hashes()
	todo := make(chan []byte)
	var done atomic.Int64
	var wg sync.WaitGroup
	for range min(provideJobs, len(sums)) {
		wg.Go(func() {
			for sum := range todo {
				h, err := mh.Encode(sum, mh.SHA2_256)
				if err == nil && n.provide(ctx, cid.NewCidV1(cid.Raw, h)) == nil {
					done.Add(1)
				}
			}
		})
	}
	for _, sum := range sums {
		if n.private.Load() || ctx.Err() != nil {
			break
		}
		todo <- sum
	}
	close(todo)
	wg.Wait()
	return len(sums) == 0 || done.Load() > 0 || n.private.Load()
}

// provide puts a record where peers of this half look for it: in the local
// network everybody answers for themselves, in the internet the table does.
func (n *P2PNode) provide(ctx context.Context, c cid.Cid) error {
	if !n.internet {
		return n.kadDHT.Provide(ctx, c, false)
	}
	ctx, cancel := context.WithTimeout(ctx, provideTime)
	defer cancel()
	return n.kadDHT.Provide(ctx, c, true)
}

// direct waits until the peer is reached without a relay.
func (n *P2PNode) direct(ctx context.Context, id peer.ID) error {
	ctx, cancel := context.WithTimeout(ctx, directTime)
	defer cancel()
	_, err := n.host.Network().DialPeer(network.WithForceDirectDial(ctx, "music"), id)
	if err == nil {
		return nil
	}
	// A relayed connection becomes a direct one by itself, when it can.
	if e := n.host.Connect(network.WithAllowLimitedConn(ctx, "music"), n.host.Peerstore().PeerInfo(id)); e != nil {
		return e
	}
	for {
		switch n.host.Network().Connectedness(id) {
		case network.Connected:
			return nil
		case network.NotConnected:
			return cmp.Or(err, errors.New("not connected"))
		}
		select {
		case <-ctx.Done():
			return ErrRelayOnly
		case <-time.After(100 * time.Millisecond):
		}
	}
}
