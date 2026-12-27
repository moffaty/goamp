package node

import (
	"context"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
)

// ContentProtocolID is the libp2p stream protocol that transfers a track's raw
// audio bytes between peers. Wire format: the client writes the track id then
// CloseWrite; the server replies with the audio bytes (empty = not held).
const ContentProtocolID = "/goamp/content/1.0"

const (
	// streamTime is how long one exchange with a peer may take.
	streamTime = 2 * time.Minute
	maxID      = 4 << 10
	maxTrack   = 256 << 20
	maxMessage = 4 << 20
)

// limitStream ends an exchange that takes too long or is no longer wanted: a
// silent peer must not hold it for ever. Call the result when done.
func limitStream(ctx context.Context, s network.Stream) func() {
	_ = s.SetDeadline(time.Now().Add(streamTime))
	stop := context.AfterFunc(ctx, func() { _ = s.Reset() })
	return func() { stop() }
}

// registerContentProtocol serves a track's bytes from the local Archive.
func (n *P2PNode) registerContentProtocol() {
	n.host.SetStreamHandler(ContentProtocolID, func(s network.Stream) {
		defer s.Close()
		if relayed(s.Conn().RemoteMultiaddr()) {
			_ = s.Reset() // somebody else's computer is not for music
			return
		}
		now := n.serving.now()
		if now.Err() != nil {
			return // same answer as for a track that is not held
		}
		defer context.AfterFunc(now, func() { _ = s.Reset() })()
		_ = s.SetDeadline(time.Now().Add(streamTime))
		// The client's CloseWrite delimits the id, so ReadAll returns just the id.
		idBytes, err := io.ReadAll(io.LimitReader(s, maxID+1))
		if err != nil || len(idBytes) > maxID {
			return
		}
		who := s.Conn().RemotePeer()
		free := n.slots.take(who)
		if free == nil {
			_ = s.Reset() // busy is not the same as not held
			return
		}
		defer free()
		defer n.hold(who)()
		data, err := n.cfg.Archive.Retrieve(context.Background(), string(idBytes))
		if err != nil || now.Err() != nil {
			return // miss/error → write nothing; client reads zero bytes.
		}
		_, _ = s.Write(data)
	})
}

// FetchContent requests a track's bytes from peerID over the content protocol.
// Returns an empty slice (no error) when the peer does not hold the track.
func (n *P2PNode) FetchContent(ctx context.Context, peerID peer.ID, trackID string) (_ []byte, err error) {
	release := n.hold(peerID)
	defer func() {
		release()
		if errors.Is(err, ErrRelayOnly) {
			n.letGo(peerID)
		}
	}()
	if n.internet {
		if err := n.direct(ctx, peerID); err != nil {
			return nil, fmt.Errorf("reach the peer: %w", err)
		}
	}
	s, err := n.host.NewStream(ctx, peerID, ContentProtocolID)
	if err != nil {
		return nil, fmt.Errorf("open content stream: %w", err)
	}
	defer s.Close()
	if relayed(s.Conn().RemoteMultiaddr()) {
		_ = s.Reset()
		return nil, ErrRelayOnly // the direct way was lost meanwhile
	}
	defer limitStream(ctx, s)()

	if _, err := s.Write([]byte(trackID)); err != nil {
		return nil, fmt.Errorf("write track id: %w", err)
	}
	// Signal end-of-request so the server can read the id and reply.
	_ = s.CloseWrite()

	data, err := io.ReadAll(io.LimitReader(s, maxTrack+1))
	if err != nil {
		return nil, fmt.Errorf("read content: %w", err)
	}
	if len(data) > maxTrack {
		_ = s.Reset()
		return nil, fmt.Errorf("content is larger than %d bytes", maxTrack)
	}
	return data, nil
}

// ProvideContent stores a track's bytes locally and announces this node as a DHT
// provider for its id, so peers can discover and fetch it.
func (n *P2PNode) ProvideContent(ctx context.Context, trackID string, data []byte) error {
	if n.cfg.Archive == nil {
		return fmt.Errorf("no archive configured")
	}
	if err := n.cfg.Archive.Store(ctx, trackID, data); err != nil {
		return fmt.Errorf("archive store: %w", err)
	}
	return n.Announce(ctx, trackID)
}

// GetContent returns a track's bytes: the local copy if held, otherwise fetched
// from a DHT provider (and cached locally). Errors when no seeder has it.
func (n *P2PNode) GetContent(ctx context.Context, trackID string) ([]byte, error) {
	if n.cfg.Archive != nil {
		if data, err := n.cfg.Archive.Retrieve(ctx, trackID); err == nil && len(data) > 0 {
			return data, nil
		}
	}

	providers, err := n.FindProviders(ctx, trackID)
	if err != nil {
		return nil, fmt.Errorf("find providers: %w", err)
	}
	for _, pid := range providers {
		if pid == n.host.ID() {
			continue
		}
		data, err := n.FetchContent(ctx, pid, trackID)
		if err != nil || len(data) == 0 {
			continue
		}
		if n.cfg.Archive != nil {
			_ = n.cfg.Archive.Store(ctx, trackID, data) // cache for future seeding
		}
		return data, nil
	}
	return nil, fmt.Errorf("no provider served content for %s", trackID)
}
