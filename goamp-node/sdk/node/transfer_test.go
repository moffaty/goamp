package node_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/archive"
	"github.com/goamp/sdk/sdk/content"
	"github.com/goamp/sdk/sdk/node"
	dht "github.com/libp2p/go-libp2p-kad-dht"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	ma "github.com/multiformats/go-multiaddr"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ sdk.Exchange = (*node.Switch)(nil)

func noise(t *testing.T, size int) []byte {
	t.Helper()
	b := make([]byte, size)
	_, err := rand.Read(b)
	require.NoError(t, err)
	return b
}

// A file goes from one computer to another, whole, and no further.
func TestShareLookupDownload(t *testing.T) {
	ctx := context.Background()
	entry := []peer.AddrInfo{info(newEntry(t))}
	from := newBoth(t, entry, content.Open(t.TempDir()))
	to := newBoth(t, entry, content.Open(t.TempDir()))
	_, err := to.Lookup(ctx, []string{"youtube:rare"})
	assert.ErrorIs(t, err, node.ErrOffline)
	require.NoError(t, from.SetNetwork(sdk.Network{Internet: true}))
	require.NoError(t, to.SetNetwork(sdk.Network{Internet: true}))
	from.SetInternetSharing(true)
	to.SetInternetSharing(true)
	got, err := to.Lookup(ctx, []string{"youtube:rare"})
	require.NoError(t, err)
	assert.Empty(t, got.Offers)
	assert.Zero(t, got.Unreachable)

	sound := noise(t, 3*content.Chunk+77)
	path := filepath.Join(t.TempDir(), "a.mp3")
	require.NoError(t, os.WriteFile(path, sound, 0o600))
	// While the network is on: the table hears of it by itself.
	file, err := from.Share(ctx, sdk.SharedFile{Path: path, Artist: "Artist", Title: "Title", Duration: 12.5, Format: "mp3", Keys: []string{"youtube:rare", "name:v1:x"}})
	require.NoError(t, err)
	require.Eventually(t, func() bool {
		got, err = to.Lookup(ctx, []string{"youtube:rare", "name:v1:x"})
		return err == nil && len(got.Offers) == 1
	}, 25*time.Second, 200*time.Millisecond)
	assert.Equal(t, sdk.Offer{File: file, Artist: "Artist", Title: "Title", Duration: 12.5, Format: "mp3", Size: int64(len(sound)), Peers: 1}, got.Offers[0])

	dst := filepath.Join(t.TempDir(), "b.mp3")
	var last atomic.Int64
	require.NoError(t, to.Download(ctx, file, dst, func(done, total int64) {
		assert.Equal(t, int64(len(sound)), total)
		assert.Greater(t, done, last.Load()-1)
		last.Store(done)
	}))
	assert.Equal(t, int64(len(sound)), last.Load())
	copied, err := os.ReadFile(dst)
	require.NoError(t, err)
	assert.True(t, bytes.Equal(sound, copied))
	assert.NoFileExists(t, dst+".part")
	assert.Error(t, to.Download(ctx, "unknown", dst, nil))

	third := newOnline(t, node.AnyAddr(node.Config{Entry: entry}))
	require.NoError(t, third.Connect(ctx, to.Online().AddrInfo()))
	again, err := third.Take(ctx, to.ID(), "youtube:rare")
	require.NoError(t, err)
	assert.Empty(t, again, "what was got is not given away without a choice")

	// The network goes off and on: what was found can still be got.
	require.NoError(t, to.SetNetwork(sdk.Network{}))
	require.ErrorIs(t, to.Download(ctx, file, dst+"2", nil), node.ErrOffline)
	require.NoError(t, to.SetNetwork(sdk.Network{Internet: true}))
	require.NoError(t, to.Download(ctx, file, dst+"2", nil))

	require.NoError(t, from.Unshare(file))
	got, err = to.Lookup(ctx, []string{"youtube:rare"})
	require.NoError(t, err)
	assert.Empty(t, got.Offers)
}

func TestLookupInTheLocalNetwork(t *testing.T) {
	ctx := context.Background()
	from, to := newBoth(t, []peer.AddrInfo{}, shares(t, "youtube:near", []byte("sound"))), newBoth(t, []peer.AddrInfo{}, nil)
	from.SetSharing(true)
	require.NoError(t, from.SetNetwork(sdk.Network{LAN: true}))
	require.NoError(t, to.SetNetwork(sdk.Network{LAN: true}))
	require.Eventually(t, func() bool {
		got, err := to.Lookup(ctx, []string{"youtube:near"})
		return err == nil && len(got.Offers) == 1
	}, 25*time.Second, 200*time.Millisecond)
}

// peerOf is somebody who has the file and answers for pieces as told.
func peerOf(t *testing.T, to *node.P2PNode, m *content.Manifest, sound []byte, chunk func(s network.Stream, i int, data []byte) error) peer.ID {
	t.Helper()
	h := newHost(t)
	h.SetStreamHandler(node.TransferProtocolID, func(s network.Stream) {
		defer s.Close()
		for {
			q, err := node.HearQuestion(s)
			if err != nil {
				return
			}
			at := q.I * content.Chunk
			if chunk(s, q.I, sound[at:at+m.Len(q.I)]) != nil {
				_ = s.Reset()
				return
			}
		}
	})
	require.NoError(t, to.Connect(context.Background(), info(h)))
	return h.ID()
}

func honest(s network.Stream, _ int, data []byte) error {
	return node.SayAnswer(s, node.Answer{Status: "ok", Size: len(data)}, data)
}

func described(t *testing.T, sound []byte) *content.Manifest {
	t.Helper()
	l := shares(t, "youtube:x", sound)
	id := l.ByKey("youtube:x")[0]
	m, err := content.Parse(l.Manifest(id), id)
	require.NoError(t, err)
	return m
}

// A peer that goes away in the middle: the rest comes from another one, and
// what was got is not asked for again.
func TestADownloadGoesOnFromAnotherPeer(t *testing.T) {
	ctx := context.Background()
	to := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}}))
	sound := noise(t, 10*content.Chunk+5)
	m := described(t, sound)
	var first, second atomic.Int64
	leaver := peerOf(t, to, m, sound, func(s network.Stream, i int, data []byte) error {
		if first.Add(1) > 5 {
			return os.ErrClosed
		}
		return honest(s, i, data)
	})
	path := filepath.Join(t.TempDir(), "x.mp3")
	err := to.Fetch(ctx, m, []peer.ID{leaver}, path, nil, func(peer.ID) { t.Error("not a liar") })
	require.Error(t, err)
	assert.NoFileExists(t, path)

	stayer := peerOf(t, to, m, sound, func(s network.Stream, i int, data []byte) error {
		second.Add(1)
		return honest(s, i, data)
	})
	require.NoError(t, to.Fetch(ctx, m, []peer.ID{stayer}, path, nil, nil))
	assert.Equal(t, int64(6), second.Load(), "5 of 11 were there")
	got, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.True(t, bytes.Equal(sound, got))
}

// Somebody sends something else, more than was said or nothing at all.
func TestAPeerThatDoesNotKeepToTheRules(t *testing.T) {
	ctx := context.Background()
	to := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}}))
	sound := noise(t, 6*content.Chunk)
	m := described(t, sound)
	good := peerOf(t, to, m, sound, honest)
	for name, bad := range map[string]func(network.Stream, int, []byte) error{
		"another sound": func(s network.Stream, i int, data []byte) error {
			return honest(s, i, make([]byte, len(data)))
		},
		"short": func(s network.Stream, i int, data []byte) error { return honest(s, i, data[1:]) },
		"endless": func(s network.Stream, _ int, _ []byte) error {
			_ = node.SayAnswer(s, node.Answer{Status: "ok", Size: 1 << 40}, nil)
			for {
				if _, err := s.Write(make([]byte, 1<<16)); err != nil {
					return err
				}
			}
		},
		"negative": func(s network.Stream, _ int, _ []byte) error {
			return node.SayAnswer(s, node.Answer{Status: "ok", Size: -1}, nil)
		},
	} {
		liar := peerOf(t, to, m, sound, bad)
		var caught atomic.Bool
		lied := func(id peer.ID) { caught.Store(caught.Load() || id == liar); assert.Equal(t, liar, id) }
		path := filepath.Join(t.TempDir(), "x.mp3")
		require.Error(t, to.Fetch(ctx, m, []peer.ID{liar}, path, nil, lied), name)
		assert.True(t, caught.Load(), name)
		assert.NoFileExists(t, path)
		require.NoError(t, to.Fetch(ctx, m, []peer.ID{liar, good}, path, nil, lied), name)
		got, err := os.ReadFile(path)
		require.NoError(t, err)
		assert.True(t, bytes.Equal(sound, got), name)
	}
}

func TestADownloadIsStopped(t *testing.T) {
	to := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}}))
	sound := noise(t, 2*content.Chunk)
	m := described(t, sound)
	silent := peerOf(t, to, m, sound, func(network.Stream, int, []byte) error { time.Sleep(20 * time.Second); return nil })
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	began := time.Now()
	err := to.Fetch(ctx, m, []peer.ID{silent}, filepath.Join(t.TempDir(), "x.mp3"), nil, nil)
	assert.ErrorIs(t, err, context.DeadlineExceeded)
	assert.Less(t, time.Since(began), 3*time.Second)
}

func TestTheUploadKeepsItsPace(t *testing.T) {
	wait := node.Pace(1 << 20)
	began := time.Now()
	for range 5 {
		require.NoError(t, wait(context.Background(), 256<<10))
	}
	// The first goes at once, each next one waits for the one before.
	assert.InDelta(t, 1.0, time.Since(began).Seconds(), 0.2)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	assert.Error(t, wait(ctx, 256<<10))
}

// The speed is what the user chose, also while the network is on.
func TestTheUploadSpeedIsChosen(t *testing.T) {
	ctx := context.Background()
	entry := []peer.AddrInfo{info(newEntry(t))}
	sound := noise(t, 4*content.Chunk)
	from := newBoth(t, entry, shares(t, "k", sound))
	from.SetInternetSharing(true)
	from.SetUploadSpeed(content.Chunk * 2 * 8 / 7)
	require.NoError(t, from.SetNetwork(sdk.Network{Internet: true}))
	to := newOnline(t, node.AnyAddr(node.Config{Entry: entry}))
	require.NoError(t, to.Connect(ctx, from.Online().AddrInfo()))
	took := func() float64 {
		began := time.Now()
		got, err := to.Take(ctx, from.ID(), "k")
		require.NoError(t, err)
		require.True(t, bytes.Equal(sound, got))
		return time.Since(began).Seconds()
	}
	assert.InDelta(t, 1.6, took(), 0.6, "two pieces a second")
	from.SetUploadSpeed(0)
	_ = took() // one piece may still wait for its turn
	assert.Less(t, took(), 0.5)
}

// Nobody having a track is something else than nobody being asked.
func TestALookupTellsWhetherTheInternetWasReached(t *testing.T) {
	gone := info(newHost(t))
	n := newBoth(t, []peer.AddrInfo{{ID: gone.ID, Addrs: []ma.Multiaddr{ma.StringCast("/ip4/127.0.0.1/tcp/1")}}}, nil)
	require.NoError(t, n.SetNetwork(sdk.Network{Internet: true}))
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	got, err := n.Lookup(ctx, []string{"k"})
	require.NoError(t, err)
	assert.False(t, got.Internet)

	n = newBoth(t, []peer.AddrInfo{info(newEntry(t))}, nil)
	require.NoError(t, n.SetNetwork(sdk.Network{Internet: true}))
	// At once: it waits for the way in.
	got, err = n.Lookup(context.Background(), []string{"k"})
	require.NoError(t, err)
	assert.True(t, got.Internet)
}

// An older version has the track, but does not speak the new protocol. That is
// not a peer that could not be reached.
func TestAnOlderVersionIsNotUnreachable(t *testing.T) {
	ctx := context.Background()
	old := newContentNode(t, archive.New(t.TempDir(), 0))
	require.NoError(t, old.ProvideContent(ctx, "youtube:old", []byte("sound")))
	to := newBoth(t, []peer.AddrInfo{}, nil)
	require.NoError(t, to.SetNetwork(sdk.Network{LAN: true}))
	connectWithRetry(t, old, to)
	got, err := to.Lookup(ctx, []string{"youtube:old"})
	require.NoError(t, err)
	assert.Equal(t, sdk.Found{Offers: []sdk.Offer{}}, got)
}

// Busy peers must not keep a free one waiting.
func TestABusyPeerLetsOthersIn(t *testing.T) {
	to := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}}))
	sound := noise(t, 4*content.Chunk)
	m := described(t, sound)
	var ids []peer.ID
	for range 5 {
		ids = append(ids, peerOf(t, to, m, sound, func(s network.Stream, _ int, _ []byte) error {
			return node.SayAnswer(s, node.Answer{Status: "busy"}, nil)
		}))
	}
	ids = append(ids, peerOf(t, to, m, sound, honest))
	began := time.Now()
	require.NoError(t, to.Fetch(context.Background(), m, ids, filepath.Join(t.TempDir(), "x.mp3"), nil, nil))
	assert.Less(t, time.Since(began), 5*time.Second)
}

func ask(t *testing.T, s network.Stream, op, what string) string {
	t.Helper()
	require.NoError(t, node.Say(s, op, what, 0))
	status, size, err := node.Hear(s)
	require.NoError(t, err)
	_, err = io.CopyN(io.Discard, s, int64(size))
	require.NoError(t, err)
	return status
}

// Those who hold streams or ask for nothing leave the places to others, and a
// slow line has time to take a piece before it asks for the next.
func TestStreamsKeepNobodyOut(t *testing.T) {
	ctx := context.Background()
	sound := noise(t, 100)
	lib := shares(t, "youtube:x", sound)
	file := lib.ByKey("youtube:x")[0]
	from := newOnline(t, node.AnyAddr(node.Config{Entry: []peer.AddrInfo{}, Library: lib}))
	from.SetSharing(true)
	open := func() network.Stream {
		h := newHost(t)
		require.NoError(t, h.Connect(ctx, from.AddrInfo()))
		s, err := h.NewStream(ctx, from.ID(), node.TransferProtocolID)
		require.NoError(t, err)
		return s
	}
	slow := open()
	assert.Equal(t, "ok", ask(t, slow, "chunk", file))
	for i := range 12 {
		s := open()
		assert.Equal(t, "none", ask(t, s, "chunk", "nothing"), i)
		assert.Equal(t, "ok", ask(t, s, "chunk", file), i)
	}
	time.Sleep(11 * time.Second)
	assert.Equal(t, "ok", ask(t, slow, "chunk", file))
}

// Many who never answer do not hide the one who does.
func TestSilentPeersDoNotHideOthers(t *testing.T) {
	ctx := context.Background()
	entry := newEntry(t)
	id, err := node.TrackCID("youtube:rare")
	require.NoError(t, err)
	for range 12 {
		h := newHost(t)
		h.SetStreamHandler(node.TransferProtocolID, func(s network.Stream) { _, _ = io.Copy(io.Discard, s) })
		require.NoError(t, h.Connect(ctx, info(entry)))
		d, err := dht.New(ctx, h, dht.Mode(dht.ModeClient))
		require.NoError(t, err)
		t.Cleanup(func() { _ = d.Close() })
		require.Eventually(t, func() bool { return d.Provide(ctx, id, true) == nil }, 10*time.Second, 100*time.Millisecond)
	}
	from := newBoth(t, []peer.AddrInfo{info(entry)}, shares(t, "youtube:rare", []byte("sound")))
	from.SetInternetSharing(true)
	require.NoError(t, from.SetNetwork(sdk.Network{Internet: true}))
	to := newBoth(t, []peer.AddrInfo{info(entry)}, nil)
	require.NoError(t, to.SetNetwork(sdk.Network{Internet: true}))
	require.Eventually(t, func() bool {
		began := time.Now()
		got, err := to.Lookup(ctx, []string{"youtube:rare"})
		require.NoError(t, err)
		require.Less(t, time.Since(began), 35*time.Second)
		return len(got.Offers) == 1 && got.Unreachable == 12
	}, 90*time.Second, time.Second)
}

// Two computers that come into the network together find each other every time.
func TestNeighboursMeet(t *testing.T) {
	for i := range 4 {
		a, b := newBoth(t, []peer.AddrInfo{}, nil), newBoth(t, []peer.AddrInfo{}, nil)
		require.NoError(t, a.SetNetwork(sdk.Network{LAN: true}))
		require.NoError(t, b.SetNetwork(sdk.Network{LAN: true}))
		met := func(s *node.Switch, id peer.ID) bool {
			return slices.ContainsFunc(s.Peers(), func(p peer.AddrInfo) bool { return p.ID == id })
		}
		require.Eventually(t, func() bool { return met(a, b.ID()) && met(b, a.ID()) }, 15*time.Second, 50*time.Millisecond, "pair %d", i)
		require.NoError(t, a.Stop())
		require.NoError(t, b.Stop())
	}
}
