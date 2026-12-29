package node

import (
	"context"
	"crypto/rand"
	"encoding/binary"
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
	pb "github.com/libp2p/go-libp2p-kad-dht/pb"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/p2p/host/autorelay"
	"github.com/libp2p/go-libp2p/p2p/net/connmgr"
	ma "github.com/multiformats/go-multiaddr"
	manet "github.com/multiformats/go-multiaddr/net"
	mh "github.com/multiformats/go-multihash"
	"google.golang.org/protobuf/proto"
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
	// readyTime is how long a lookup waits for the way into the network.
	readyTime = 20 * time.Second
	// moveEvery keeps a computer whose addresses jump from telling them all day.
	moveEvery      = 10 * time.Minute
	savePeersEvery = 10 * time.Minute
)

// NewInternet creates the half of the node that meets peers over the internet,
// through the public IPFS table and without a server of ours. It has a port of
// its own: whoever comes to it is a stranger, whatever the address looks like.
//
// It only asks the table and serves the library once sharing is on, in checked
// pieces: the older protocol of the local network knows no such thing. Tastes and the
// catalog stay in the local network.
func NewInternet(cfg Config) (*P2PNode, error) {
	n := &P2PNode{cfg: cfg, internet: true, shared: make(chan struct{}, 1),
		pieces: newSlots(8, 2), asks: newSlots(8, 2)}
	n.setUpload(uploadSpeed)
	build := func(listen []string) error {
		cm, err := connmgr.NewConnManager(32, 64)
		if err != nil {
			return err
		}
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
		// It closes the manager together with itself.
		if n.host, err = libp2p.New(opts...); err != nil {
			cm.Close()
		}
		return err
	}
	if cfg.ListenAddr != "" {
		if err := build([]string{cfg.ListenAddr}); err != nil {
			return nil, err
		}
		return n, nil
	}
	err := build(listenOn(keptPort(cfg.PortFile)))
	if err == nil && listensFully(n.host.Network().ListenAddresses()) {
		return n, nil
	}
	// Another program has the port, maybe for one of the two only. Take a new
	// one and keep that.
	if err == nil {
		_ = n.host.Close()
	}
	if cfg.PortFile != "" {
		_ = os.Remove(cfg.PortFile)
	}
	if err := build(listenOn(keptPort(cfg.PortFile))); err != nil {
		return nil, err
	}
	return n, nil
}

// listensFully: over TCP and QUIC. Not every computer has IPv6.
func listensFully(as []ma.Multiaddr) bool {
	var tcp, quic bool
	for _, a := range as {
		if _, err := a.ValueForProtocol(ma.P_IP4); err != nil {
			continue
		}
		if _, err := a.ValueForProtocol(ma.P_TCP); err == nil {
			tcp = true
		}
		if _, err := a.ValueForProtocol(ma.P_QUIC_V1); err == nil {
			quic = true
		}
	}
	return tcp && quic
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
	for range 10 {
		l, err := net.Listen("tcp4", ":0")
		if err != nil {
			return 0
		}
		p := l.Addr().(*net.TCPAddr).Port
		u, err := net.ListenPacket("udp4", fmt.Sprintf(":%d", p))
		_ = l.Close()
		if err != nil {
			continue
		}
		_ = u.Close()
		_ = os.WriteFile(path, []byte(strconv.Itoa(p)), 0o600)
		return p
	}
	return 0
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
// network. With IPv6 those look like public ones.
func (n *P2PNode) mayDial(a ma.Multiaddr) bool {
	return n.cfg.anyAddr || (manet.IsPublicAddr(a) && !nearby(a) && !translated(a))
}

// translated: 64:ff9b:1::/48 is a way to IPv4 addresses inside a network.
func translated(a ma.Multiaddr) bool {
	ip, err := manet.ToIP(a)
	_, local, _ := net.ParseCIDR("64:ff9b:1::/48")
	return err == nil && local.Contains(ip)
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
	if n.cfg.Library != nil {
		n.registerTransferProtocol()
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

// ready waits until the table can be asked: after the network opens that takes
// some seconds, and until then it would say that nobody has anything.
func (n *P2PNode) ready(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, readyTime)
	defer cancel()
	for {
		if kad := n.table.Load(); kad != nil && kad.RoutingTable().Size() > 0 {
			return true
		}
		if ctx.Err() != nil {
			return false
		}
		pause(ctx, 200*time.Millisecond)
	}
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
// when the addresses change and before the records are forgotten. What the
// table did not take is told again in a minute.
func (n *P2PNode) announceOnline(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	var where string
	var left [][]byte
	var version uint64
	told := map[string]bool{}
	// last is when everything was told, tried when something was.
	var last, tried, next time.Time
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
		if now == "" || n.kadDHT.RoutingTable().Size() == 0 {
			where, next = "", time.Time{}
			continue
		}
		serving := n.serving.now()
		if serving.Err() != nil {
			continue
		}
		// The first address is often one nobody reaches, and then one through a
		// relay comes: that is told at once.
		v := n.cfg.Library.Version()
		fresh := way(now) != way(where) || (now != where && !time.Now().Before(next)) || time.Since(last) >= announceEvery
		switch {
		case fresh:
			where, last, next = now, time.Now(), time.Now().Add(moveEvery)
			clear(told)
		case v != version: // something new is shared
		case len(left) == 0 || time.Since(tried) < n.cfg.retry():
			continue
		}
		version, tried = v, time.Now()
		left = nil
		for _, sum := range n.cfg.Library.Hashes() {
			if !told[string(sum)] {
				left = append(left, sum)
			}
		}
		left = n.announceAll(serving, left, way(now), told)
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

// way tells how others come to these addresses.
func way(addrs string) string {
	var direct, relay bool
	for _, a := range strings.Fields(addrs) {
		if strings.Contains(a, "/p2p-circuit") {
			relay = true
		} else {
			direct = true
		}
	}
	return fmt.Sprint(direct, relay)
}

// announceAll returns what the table did not take. It gives up when others come
// another way than when it began.
func (n *P2PNode) announceAll(ctx context.Context, sums [][]byte, came string, told map[string]bool) (left [][]byte) {
	todo := make(chan []byte)
	var mu sync.Mutex
	var wg sync.WaitGroup
	for range min(provideJobs, len(sums)) {
		wg.Go(func() {
			for sum := range todo {
				h, err := mh.Encode(sum, mh.SHA2_256)
				if err == nil {
					err = n.provide(ctx, cid.NewCidV1(cid.Raw, h))
				}
				mu.Lock()
				if err != nil {
					left = append(left, sum)
				} else {
					told[string(sum)] = true
				}
				mu.Unlock()
			}
		})
	}
	sent := 0
	for _, sum := range sums {
		if ctx.Err() != nil || way(addrsText(n.host.Addrs())) != came {
			break
		}
		todo <- sum
		sent++
	}
	close(todo)
	wg.Wait()
	return append(left, sums[sent:]...)
}

// provide puts a record where peers of this half look for it: in the local
// network everybody answers for themselves, in the internet the table does.
func (n *P2PNode) provide(ctx context.Context, c cid.Cid) error {
	if !n.internet {
		return n.kadDHT.Provide(ctx, c, false)
	}
	ctx, cancel := context.WithTimeout(ctx, provideTime)
	defer cancel()
	// Not kadDHT.Provide: without the internet it says that all went well.
	near, err := n.kadDHT.GetClosestPeers(ctx, string(c.Hash()))
	if err != nil {
		return err
	}
	msg := pb.NewMessage(pb.Message_ADD_PROVIDER, c.Hash(), 0)
	msg.ProviderPeers = pb.RawPeerInfosToPBPeers([]peer.AddrInfo{{ID: n.host.ID(), Addrs: n.host.Addrs()}})
	body, err := proto.Marshal(msg)
	if err != nil {
		return err
	}
	body = append(binary.AppendUvarint(nil, uint64(len(body))), body...)
	var took atomic.Int64
	var wg sync.WaitGroup
	for _, p := range near {
		wg.Go(func() {
			if n.tell(ctx, p, body) == nil {
				took.Add(1)
			}
		})
	}
	wg.Wait()
	if took.Load() == 0 {
		return errors.New("no peer took the record")
	}
	return nil
}

// tell sends one message of the table. A record gets no answer.
func (n *P2PNode) tell(ctx context.Context, to peer.ID, body []byte) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	s, err := n.host.NewStream(ctx, to, dht.ProtocolDHT)
	if err != nil {
		return err
	}
	defer s.Close()
	_ = s.SetDeadline(time.Now().Add(10 * time.Second))
	_, err = s.Write(body)
	return err
}

func (n *P2PNode) reached(id peer.ID) bool {
	return slices.ContainsFunc(n.host.Network().ConnsToPeer(id), func(c network.Conn) bool {
		return !relayed(c.RemoteMultiaddr())
	})
}

// direct waits until the peer is reached without a relay. A relay that sets no
// limits looks like a plain connection, so the address decides.
func (n *P2PNode) direct(ctx context.Context, id peer.ID) error {
	if n.reached(id) {
		return nil
	}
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
		if n.reached(id) {
			return nil
		}
		if len(n.host.Network().ConnsToPeer(id)) == 0 {
			return err
		}
		select {
		case <-ctx.Done():
			return ErrRelayOnly
		case <-time.After(100 * time.Millisecond):
		}
	}
}

// letGo closes the way through a relay after it did not become a direct one:
// only a new one makes both sides try again. Not while another exchange waits.
func (n *P2PNode) letGo(id peer.ID) {
	if n.host.ConnManager().IsProtected(id, "") {
		return
	}
	for _, c := range n.host.Network().ConnsToPeer(id) {
		if relayed(c.RemoteMultiaddr()) {
			_ = c.Close()
		}
	}
}
