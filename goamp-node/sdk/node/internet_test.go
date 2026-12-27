package node_test

import (
	"context"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/archive"
	"github.com/goamp/sdk/sdk/node"
	"github.com/libp2p/go-libp2p"
	dht "github.com/libp2p/go-libp2p-kad-dht"
	"github.com/libp2p/go-libp2p/core/host"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/core/peerstore"
	"github.com/libp2p/go-libp2p/p2p/protocol/circuitv2/client"
	"github.com/libp2p/go-libp2p/p2p/protocol/circuitv2/relay"
	ma "github.com/multiformats/go-multiaddr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newHost(t *testing.T) host.Host {
	t.Helper()
	h, err := libp2p.New(libp2p.ListenAddrStrings(loopback))
	require.NoError(t, err)
	t.Cleanup(func() { _ = h.Close() })
	return h
}

func info(h host.Host) peer.AddrInfo { return peer.AddrInfo{ID: h.ID(), Addrs: h.Addrs()} }

// newEntry stands for the public network: a peer that keeps the table.
func newEntry(t *testing.T) host.Host {
	t.Helper()
	h := newHost(t)
	d, err := dht.New(context.Background(), h, dht.Mode(dht.ModeServer))
	require.NoError(t, err)
	t.Cleanup(func() { _ = d.Close() })
	return h
}

func newOnline(t *testing.T, cfg node.Config) *node.P2PNode {
	t.Helper()
	cfg.ListenAddr = loopback
	n, err := node.NewInternet(cfg)
	require.NoError(t, err)
	require.NoError(t, n.Start(context.Background()))
	t.Cleanup(func() { _ = n.Stop() })
	return n
}

func finds(n *node.P2PNode, id string, who peer.ID) bool {
	ps, _ := n.FindProviders(context.Background(), id)
	for _, p := range ps {
		if p == who {
			return true
		}
	}
	return false
}

// Two nodes that never heard of each other meet through a third one, which is
// no server of ours, and a track goes from one to the other.
func TestInternetFindsThroughEntry(t *testing.T) {
	ctx := context.Background()
	entry := []peer.AddrInfo{info(newEntry(t))}
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:rare", []byte("sound")))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: entry, Archive: arch}))
	client := newOnline(t, node.AnyAddr(node.Config{Entry: entry, Archive: archive.New(t.TempDir(), 0)}))

	time.Sleep(3 * time.Second)
	assert.False(t, finds(client, "youtube:rare", server.ID()), "nothing is told before sharing")
	got, err := client.FetchContent(ctx, server.ID(), "youtube:rare")
	if err == nil {
		assert.Empty(t, got, "nothing is served before sharing")
	}

	server.SetSharing(true)
	require.Eventually(t, func() bool { return finds(client, "youtube:rare", server.ID()) }, 20*time.Second, 200*time.Millisecond)
	got, err = client.FetchContent(ctx, server.ID(), "youtube:rare")
	require.NoError(t, err)
	assert.Equal(t, "sound", string(got))

	server.SetSharing(false)
	got, err = client.FetchContent(ctx, server.ID(), "youtube:rare")
	require.NoError(t, err)
	assert.Empty(t, got)
}

// The home network is nobody's business, and nobody sends the node into it.
func TestInternetOnlyHidesPrivateAddresses(t *testing.T) {
	entry := newEntry(t)
	n := newOnline(t, node.Config{Entry: []peer.AddrInfo{info(entry)}})
	time.Sleep(time.Second)
	assert.Empty(t, n.AddrInfo().Addrs)
	assert.Empty(t, entry.Network().Conns(), "a private address was dialed")
}

func newBoth(t *testing.T, entry []peer.AddrInfo, arch sdk.Archive) *node.Switch {
	t.Helper()
	s, err := node.NewSwitch(node.AnyAddr(node.Config{
		PrivKey: newKey(t), ListenAddr: loopback, InternetListen: loopback, Entry: entry, Archive: arch,
	}))
	require.NoError(t, err)
	t.Cleanup(func() { _ = s.Stop() })
	return s
}

func TestLanOnlyNeverDialsEntry(t *testing.T) {
	entry := newEntry(t)
	s := newBoth(t, []peer.AddrInfo{info(entry)}, archive.New(t.TempDir(), 0))
	s.SetSharing(true)
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true}))
	time.Sleep(2 * time.Second)
	assert.Empty(t, entry.Network().Conns())

	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true, Internet: true}))
	require.Eventually(t, func() bool { return len(entry.Network().Conns()) > 0 }, 10*time.Second, 50*time.Millisecond)
	assert.Equal(t, sdk.Network{LAN: true, Internet: true}, s.Network())
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true}))
	require.Eventually(t, func() bool { return len(entry.Network().Conns()) == 0 }, 10*time.Second, 50*time.Millisecond)
	assert.True(t, answers(t, s.AddrInfo()), "the local network stayed")
}

// What was allowed for the local network is not for strangers, and the other
// way round; tastes and the catalog are not for them at all.
func TestSharingIsKeptApart(t *testing.T) {
	ctx := context.Background()
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:mine", []byte("sound")))
	s := newBoth(t, []peer.AddrInfo{info(newEntry(t))}, arch)
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true, Internet: true}))
	lan := newContentNode(t, archive.New(t.TempDir(), 0))
	connectWithRetry(t, lan, s)
	far := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}}))
	require.NoError(t, far.Connect(ctx, s.Online().AddrInfo()))

	for _, c := range []sdk.Network{{LAN: true}, {Internet: true}, {}, {LAN: true, Internet: true}} {
		s.SetSharing(c.LAN)
		s.SetInternetSharing(c.Internet)
		near, err := lan.FetchContent(ctx, s.ID(), "youtube:mine")
		require.NoError(t, err)
		assert.Equal(t, c.LAN, len(near) > 0, "local network, %+v", c)
		away, err := far.FetchContent(ctx, s.ID(), "youtube:mine")
		require.NoError(t, err)
		assert.Equal(t, c.Internet, len(away) > 0, "internet, %+v", c)
	}
	for _, p := range s.Online().Host().Mux().Protocols() {
		assert.NotContains(t, string(p), "/meshsub/")
		assert.NotEqual(t, node.CatalogProtocolID, string(p))
	}
}

// Playing a track asks the local network only.
func TestPlayingIsNotToldToTheInternet(t *testing.T) {
	ctx := context.Background()
	entry := []peer.AddrInfo{info(newEntry(t))}
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:rare", []byte("sound")))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: entry, Archive: arch}))
	server.SetSharing(true)
	s := newBoth(t, entry, archive.New(t.TempDir(), 0))
	require.NoError(t, s.SetNetwork(sdk.Network{Internet: true}))
	require.Eventually(t, func() bool { return finds(s.Online(), "youtube:rare", server.ID()) }, 20*time.Second, 200*time.Millisecond)
	_, err := s.GetContent(ctx, "youtube:rare")
	assert.ErrorIs(t, err, node.ErrOffline)
}

// Music does not go through somebody else's computer: neither served nor asked.
func TestMusicNeverGoesThroughARelay(t *testing.T) {
	t.Run("usual", func(t *testing.T) { throughARelay(t) })
	// Such a relay looks like a plain connection.
	t.Run("without limits", func(t *testing.T) { throughARelay(t, relay.WithInfiniteLimits()) })
}

func throughARelay(t *testing.T, limits ...relay.Option) {
	ctx := context.Background()
	mid := newHost(t)
	r, err := relay.New(mid, limits...)
	require.NoError(t, err)
	t.Cleanup(func() { _ = r.Close() })
	through := func(id peer.ID) peer.AddrInfo {
		return peer.AddrInfo{ID: id, Addrs: []ma.Multiaddr{ma.StringCast("/p2p/" + mid.ID().String() + "/p2p-circuit")}}
	}

	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:mine", []byte("sound")))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}, Archive: arch}))
	server.SetSharing(true)
	require.NoError(t, server.Connect(ctx, info(mid)))
	_, err = client.Reserve(ctx, server.Host(), info(mid))
	require.NoError(t, err)

	// Nobody can come to the guest but through the relay.
	guest, err := libp2p.New(libp2p.NoListenAddrs, libp2p.EnableRelay())
	require.NoError(t, err)
	t.Cleanup(func() { _ = guest.Close() })
	require.NoError(t, guest.Connect(ctx, info(mid)))
	lim := network.WithAllowLimitedConn(ctx, "test")
	require.NoError(t, guest.Connect(lim, through(server.ID())))
	st, err := guest.NewStream(lim, server.ID(), node.ContentProtocolID)
	require.NoError(t, err)
	_, _ = st.Write([]byte("youtube:mine"))
	_ = st.CloseWrite()
	n, err := st.Read(make([]byte, 16))
	assert.Zero(t, n)
	assert.Error(t, err)

	// The other way: a peer that is only behind the relay.
	_, err = client.Reserve(ctx, guest, info(mid))
	require.NoError(t, err)
	asker := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}}))
	require.NoError(t, asker.Connect(ctx, info(mid)))
	asker.Host().Peerstore().AddAddrs(guest.ID(), through(guest.ID()).Addrs, peerstore.PermanentAddrTTL)
	short, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	_, err = asker.FetchContent(short, guest.ID(), "youtube:mine")
	assert.ErrorIs(t, err, node.ErrRelayOnly)
	assert.Empty(t, asker.Host().Network().ConnsToPeer(guest.ID()), "the next try begins anew")
}

func TestPeersAreRemembered(t *testing.T) {
	entry := newEntry(t)
	file := filepath.Join(t.TempDir(), "peers.json")
	first := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{info(entry)}, PeersFile: file}))
	require.Eventually(t, func() bool { return len(first.Peers()) > 0 }, 10*time.Second, 50*time.Millisecond)
	require.Eventually(t, func() bool {
		_ = first.Stop()
		return len(node.LoadPeers(file)) > 0
	}, 5*time.Second, 100*time.Millisecond)

	// Without any entry point.
	second := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}, PeersFile: file}))
	require.Eventually(t, func() bool { return len(second.Peers()) > 0 }, 10*time.Second, 50*time.Millisecond)
}

func TestPeersFileSurvivesDamage(t *testing.T) {
	file := filepath.Join(t.TempDir(), "peers.json")
	assert.Empty(t, node.LoadPeers(file), "no file")
	h := newHost(t)
	require.NoError(t, node.SavePeers(file, []peer.AddrInfo{info(h)}))
	assert.Equal(t, h.ID(), node.LoadPeers(file)[0].ID)
	good, err := os.ReadFile(file)
	require.NoError(t, err)
	for _, bad := range []string{"", "{", "[1,2]", `["nonsense","/ip4/1.2.3.4/tcp/1"]`, string(good[:len(good)/2])} {
		require.NoError(t, os.WriteFile(file, []byte(bad), 0o600))
		assert.Empty(t, node.LoadPeers(file), "%q", bad)
	}
}

func TestPortIsKept(t *testing.T) {
	file := filepath.Join(t.TempDir(), "port")
	p := node.KeptPort(file)
	assert.NotZero(t, p)
	assert.Equal(t, p, node.KeptPort(file))
	require.NoError(t, os.WriteFile(file, []byte("99999999"), 0o600))
	assert.NotEqual(t, 99999999, node.KeptPort(file))
	assert.Zero(t, node.KeptPort(""))
}

func TestNearby(t *testing.T) {
	for a, want := range map[string]bool{
		"/ip4/127.0.0.1/tcp/1":    true,
		"/ip4/192.168.1.5/tcp/1":  true,
		"/ip4/10.1.2.3/udp/1":     true,
		"/ip6/fe80::1/tcp/1":      true,
		"/ip6/fd00::1/tcp/1":      true,
		"/ip4/8.8.8.8/tcp/1":      false,
		"/ip4/100.64.1.1/tcp/1":   false,
		"/ip6/2606:4700::1/tcp/1": false,
		"/dns4/example.com/tcp/1": false,
	} {
		assert.Equal(t, want, node.Nearby(ma.StringCast(a)), a)
	}
}

// The table looks alive for a while after the internet is gone. What was told
// into the void is told again.
func TestAnnouncesAgainAfterAnOutage(t *testing.T) {
	ctx := context.Background()
	key := newKey(t)
	open := func(addr string) host.Host {
		h, err := libp2p.New(libp2p.Identity(key), libp2p.ListenAddrStrings(addr))
		require.NoError(t, err)
		d, err := dht.New(ctx, h, dht.Mode(dht.ModeServer))
		require.NoError(t, err)
		t.Cleanup(func() { _ = d.Close(); _ = h.Close() })
		return h
	}
	entry := open(loopback)
	where := info(entry)
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:rare", []byte("sound")))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{where}, Archive: arch}))
	require.Eventually(t, func() bool { return len(server.Peers()) > 0 }, 10*time.Second, 50*time.Millisecond)
	time.Sleep(time.Second)
	require.NoError(t, entry.Close())
	server.SetSharing(true)
	time.Sleep(3 * time.Second)

	open(where.Addrs[0].String())
	client := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{where}}))
	require.Eventually(t, func() bool {
		_ = server.Connect(ctx, where)
		return finds(client, "youtube:rare", server.ID())
	}, 40*time.Second, 500*time.Millisecond)
}

// slow opens a track and does not read it to the end.
func slow(t *testing.T, h host.Host, to peer.ID, id string) network.Stream {
	t.Helper()
	s, err := h.NewStream(context.Background(), to, node.ContentProtocolID)
	require.NoError(t, err)
	_ = s.SetDeadline(time.Now().Add(20 * time.Second))
	_, err = s.Write([]byte(id))
	require.NoError(t, err)
	return s
}

func TestSharingOffStopsWhatIsBeingGiven(t *testing.T) {
	ctx := context.Background()
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:big", make([]byte, 40<<20)))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}, Archive: arch}))
	server.SetSharing(true)
	early, late := newHost(t), newHost(t)
	require.NoError(t, early.Connect(ctx, server.AddrInfo()))
	require.NoError(t, late.Connect(ctx, server.AddrInfo()))

	begun := slow(t, early, server.ID(), "youtube:big")
	require.NoError(t, begun.CloseWrite())
	_, err := io.ReadFull(begun, make([]byte, 1<<10))
	require.NoError(t, err)
	asked := slow(t, late, server.ID(), "youtube:") // not said to the end yet
	time.Sleep(200 * time.Millisecond)

	server.SetSharing(false)
	got, err := io.Copy(io.Discard, begun)
	assert.Error(t, err)
	assert.Less(t, got, int64(40<<20-1<<10))
	_, _ = asked.Write([]byte("big"))
	_ = asked.CloseWrite()
	got, _ = io.Copy(io.Discard, asked)
	assert.Zero(t, got)
}

func TestAStrangerDoesNotTakeAllMemory(t *testing.T) {
	ctx := context.Background()
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:big", make([]byte, 40<<20)))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}, Archive: arch}))
	server.SetSharing(true)
	// given tells whether the first bytes come.
	given := func(h host.Host) (network.Stream, bool) {
		s := slow(t, h, server.ID(), "youtube:big")
		_ = s.CloseWrite()
		_, err := io.ReadFull(s, make([]byte, 1<<10))
		return s, err == nil
	}
	var first network.Stream
	for i := range 4 {
		h := newHost(t)
		require.NoError(t, h.Connect(ctx, server.AddrInfo()))
		s, ok := given(h)
		assert.Equal(t, i < 3, ok, "peer %d", i)
		_, again := given(h)
		assert.False(t, again, "one at a time for a peer")
		if i == 0 {
			first = s
		}
	}
	_ = first.Reset()
	h := newHost(t)
	require.NoError(t, h.Connect(ctx, server.AddrInfo()))
	require.Eventually(t, func() bool { _, ok := given(h); return ok }, 10*time.Second, 100*time.Millisecond, "the place is free again")
}

func TestTheConnectionIsHeldWhileATrackGoes(t *testing.T) {
	ctx := context.Background()
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:big", make([]byte, 40<<20)))
	server := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}, Archive: arch}))
	server.SetSharing(true)
	h := newHost(t)
	require.NoError(t, h.Connect(ctx, server.AddrInfo()))
	held := func() bool { return server.Host().ConnManager().IsProtected(h.ID(), "") }
	assert.False(t, held())
	s := slow(t, h, server.ID(), "youtube:big")
	require.NoError(t, s.CloseWrite())
	require.Eventually(t, held, 5*time.Second, 20*time.Millisecond)
	_, err := io.Copy(io.Discard, s)
	require.NoError(t, err)
	require.Eventually(t, func() bool { return !held() }, 5*time.Second, 20*time.Millisecond)
}

// A program that took only one of the two leaves the node without half its ways.
func TestABusyPortIsReplaced(t *testing.T) {
	for _, what := range []string{"tcp4", "udp4"} {
		file := filepath.Join(t.TempDir(), "port")
		old := node.KeptPort(file)
		addr := fmt.Sprintf(":%d", old)
		if what == "tcp4" {
			l, err := net.Listen(what, addr)
			require.NoError(t, err)
			defer l.Close()
		} else {
			l, err := net.ListenPacket(what, addr)
			require.NoError(t, err)
			defer l.Close()
		}
		n, err := node.NewInternet(node.Config{Entry: []peer.AddrInfo{}, PortFile: file})
		require.NoError(t, err)
		b, err := os.ReadFile(file)
		require.NoError(t, err)
		now := string(b)
		assert.NotEqual(t, strconv.Itoa(old), now)
		var on []string
		for _, a := range n.Host().Network().ListenAddresses() {
			on = append(on, a.String())
		}
		assert.Contains(t, on, "/ip4/0.0.0.0/tcp/"+now, what)
		assert.Contains(t, on, "/ip4/0.0.0.0/udp/"+now+"/quic-v1", what)
		require.NoError(t, n.Stop())
	}
}

func TestStrangersDoNotSendUsHome(t *testing.T) {
	for a, want := range map[string]bool{
		"/ip4/8.8.8.8/tcp/1":             true,
		"/ip6/2606:4700::1/udp/1":        true,
		"/ip4/192.168.1.1/tcp/80":        false,
		"/ip4/127.0.0.1/tcp/80":          false,
		"/ip6/64:ff9b:1::c0a8:101/tcp/1": false,
	} {
		assert.Equal(t, want, node.MayDial(ma.StringCast(a)), a)
	}
	// Next to this computer, though it may look public.
	ours, err := net.InterfaceAddrs()
	require.NoError(t, err)
	for _, o := range ours {
		ip := o.(*net.IPNet).IP
		v := "ip4"
		if ip.To4() == nil {
			v = "ip6"
		}
		assert.False(t, node.MayDial(ma.StringCast("/"+v+"/"+ip.String()+"/tcp/80")))
	}
}

func TestWay(t *testing.T) {
	direct, relay := "/ip4/1.2.3.4/tcp/1", "/ip4/5.6.7.8/tcp/1/p2p/x/p2p-circuit"
	assert.Equal(t, node.Way(direct), node.Way(direct+" /ip4/1.2.3.4/tcp/2"))
	assert.NotEqual(t, node.Way(direct), node.Way(relay))
	assert.NotEqual(t, node.Way(relay), node.Way(direct+" "+relay))
}
