package node_test

import (
	"context"
	"crypto/rand"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/goamp/sdk/proto"
	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/archive"
	"github.com/goamp/sdk/sdk/node"
	"github.com/libp2p/go-libp2p/core/crypto"
	"github.com/libp2p/go-libp2p/core/host"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/p2p/discovery/mdns"
	manet "github.com/multiformats/go-multiaddr/net"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/libp2p/go-libp2p"
)

var _ sdk.Networked = (*node.Switch)(nil)

func newKey(t *testing.T) crypto.PrivKey {
	t.Helper()
	key, _, err := crypto.GenerateEd25519Key(rand.Reader)
	require.NoError(t, err)
	return key
}

func newSwitch(t *testing.T, listen string) *node.Switch {
	t.Helper()
	s, err := node.NewSwitch(node.Config{PrivKey: newKey(t), ListenAddr: listen, Archive: archive.New(t.TempDir(), 0)})
	require.NoError(t, err)
	t.Cleanup(func() { _ = s.Stop() })
	return s
}

func answers(t *testing.T, info peer.AddrInfo) bool {
	t.Helper()
	require.NotEmpty(t, info.Addrs)
	for _, a := range info.Addrs {
		na, err := manet.ToNetAddr(a)
		require.NoError(t, err)
		c, err := net.DialTimeout("tcp", na.String(), time.Second)
		if err == nil {
			_ = c.Close()
			return true
		}
	}
	return false
}

const loopback = "/ip4/127.0.0.1/tcp/0"

func TestSwitchNeedsAKey(t *testing.T) {
	_, err := node.NewSwitch(node.Config{})
	assert.Error(t, err)
}

func TestSwitchStartsSilent(t *testing.T) {
	s := newSwitch(t, loopback)
	require.NoError(t, s.Start(context.Background()))
	assert.Equal(t, sdk.Network{}, s.Network())
	assert.Empty(t, s.AddrInfo().Addrs)
	assert.Empty(t, s.Peers())
	assert.NotEmpty(t, s.ID(), "the number of the node is known without a network")
}

func TestSwitchOnAndOff(t *testing.T) {
	s := newSwitch(t, loopback)
	id := s.ID()
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true}))
	on := s.AddrInfo()
	assert.True(t, answers(t, on))
	assert.Equal(t, id, on.ID)

	require.NoError(t, s.SetNetwork(sdk.Network{}))
	assert.False(t, answers(t, on), "the port is closed")
	assert.Equal(t, id, s.ID())
}

// Clicking the switch again and again leaves its last state and no open ports.
func TestSwitchRepeatedKeepsOne(t *testing.T) {
	s := newSwitch(t, loopback)
	var mu sync.Mutex
	var seen []peer.AddrInfo
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			assert.NoError(t, s.SetNetwork(sdk.Network{LAN: i%2 == 0}))
			if a := s.AddrInfo(); len(a.Addrs) > 0 {
				mu.Lock()
				seen = append(seen, a)
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true}))
	seen = append(seen, s.AddrInfo())
	require.NoError(t, s.SetNetwork(sdk.Network{}))
	for _, a := range seen {
		assert.False(t, answers(t, a))
	}
}

func TestSwitchKeepsSharing(t *testing.T) {
	ctx := context.Background()
	for _, share := range []bool{true, false} {
		server := newSwitch(t, loopback)
		require.NoError(t, server.ProvideContent(ctx, "youtube:kept", []byte("sound")), "kept without a network")
		server.SetSharing(share)
		require.NoError(t, server.SetNetwork(sdk.Network{LAN: true}))

		client := newContentNode(t, archive.New(t.TempDir(), 0))
		connectWithRetry(t, client, server)
		got, err := client.FetchContent(ctx, server.ID(), "youtube:kept")
		require.NoError(t, err)
		if share {
			assert.Equal(t, "sound", string(got))
		} else {
			assert.Empty(t, got)
		}
	}
}

func TestSwitchOffAnswers(t *testing.T) {
	ctx := context.Background()
	s := newSwitch(t, loopback)
	require.NoError(t, s.ProvideContent(ctx, "youtube:mine", []byte("sound")))
	got, err := s.GetContent(ctx, "youtube:mine")
	require.NoError(t, err)
	assert.Equal(t, "sound", string(got))

	_, err = s.GetContent(ctx, "youtube:other")
	assert.ErrorIs(t, err, node.ErrOffline)
	assert.ErrorIs(t, s.PublishProfile(ctx, &proto.TasteProfile{}), node.ErrOffline)
}

func TestSwitchStoppedStaysOff(t *testing.T) {
	s := newSwitch(t, loopback)
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true}))
	require.NoError(t, s.Stop())
	assert.Error(t, s.SetNetwork(sdk.Network{LAN: true}))
	assert.Empty(t, s.AddrInfo().Addrs)
}

type found struct {
	id   peer.ID
	seen chan struct{}
	once sync.Once
}

func (f *found) HandlePeerFound(p peer.AddrInfo) {
	if p.ID == f.id {
		f.once.Do(func() { close(f.seen) })
	}
}

// looks tells whether a newcomer on the local network can find id.
func looks(t *testing.T, id peer.ID, wait time.Duration) bool {
	t.Helper()
	var h host.Host
	h, err := libp2p.New(libp2p.ListenAddrStrings("/ip4/0.0.0.0/tcp/0"))
	require.NoError(t, err)
	defer h.Close()
	f := &found{id: id, seen: make(chan struct{})}
	svc := mdns.NewMdnsService(h, "goamp._tcp", f)
	require.NoError(t, svc.Start())
	defer svc.Close()
	select {
	case <-f.seen:
		return true
	case <-time.After(wait):
		return false
	}
}

// Off means nobody finds this computer any more, not only a closed port.
func TestSwitchOffIsNotFoundOnTheLocalNetwork(t *testing.T) {
	s := newSwitch(t, "/ip4/0.0.0.0/tcp/0")
	require.NoError(t, s.SetNetwork(sdk.Network{LAN: true}))
	if !looks(t, s.ID(), 5*time.Second) {
		t.Skip("no local discovery on this machine")
	}
	require.NoError(t, s.SetNetwork(sdk.Network{}))
	assert.False(t, looks(t, s.ID(), 4*time.Second))
}
