package node

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"

	goamppb "github.com/goamp/sdk/proto"
	"github.com/goamp/sdk/sdk"
	"github.com/libp2p/go-libp2p/core/peer"
)

// ErrOffline is the answer to anything that needs peers while the network is off.
var ErrOffline = sdk.ErrOffline

// Switch is a node whose network goes on and off while it runs. It starts off:
// no port is open and nobody is looked for until SetNetwork.
type Switch struct {
	cfg Config
	id  peer.ID
	// serving is held while sharing is remembered and applied, so that an old
	// answer never lands after a newer one.
	serving sync.Mutex
	sharing bool
	// current is nil while the network is off.
	current atomic.Pointer[P2PNode]

	mu        sync.Mutex // held while the network changes
	network   sdk.Network
	stopped   bool
	protocols []sdk.Protocol
}

// NewSwitch needs cfg.PrivKey: the node keeps its number when the network goes
// off and on.
func NewSwitch(cfg Config) (*Switch, error) {
	if cfg.PrivKey == nil {
		return nil, errors.New("the node needs a key")
	}
	id, err := peer.IDFromPrivateKey(cfg.PrivKey)
	if err != nil {
		return nil, fmt.Errorf("peer id: %w", err)
	}
	return &Switch{cfg: cfg, id: id}, nil
}

// SetNetwork opens or closes the network. Asking for what is already there
// changes nothing.
func (s *Switch) SetNetwork(want sdk.Network) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped {
		return errors.New("the node is stopped")
	}
	if want == s.network {
		return nil
	}
	if err := s.close(); err != nil {
		return err
	}
	if want == (sdk.Network{}) {
		return nil
	}
	// Not the context of a request: the network outlives it.
	ctx := context.Background()
	n, err := New(ctx, s.cfg)
	if err != nil {
		return err
	}
	for _, p := range s.protocols {
		n.RegisterProtocol(p)
	}
	// It serves nothing until told, so it may start before.
	if err := n.Start(ctx); err != nil {
		_ = n.Stop()
		return err
	}
	s.serving.Lock()
	defer s.serving.Unlock()
	s.current.Store(n)
	s.network = want
	n.SetSharing(s.sharing)
	return nil
}

// close is called with mu held.
func (s *Switch) close() error {
	n := s.current.Swap(nil)
	s.network = sdk.Network{}
	if n == nil {
		return nil
	}
	return n.Stop()
}

// Network tells what is on now.
func (s *Switch) Network() sdk.Network {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.network
}

// Start does nothing: the network waits for SetNetwork.
func (s *Switch) Start(context.Context) error { return nil }

// Stop closes the network for good.
func (s *Switch) Stop() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopped = true
	return s.close()
}

func (s *Switch) ID() peer.ID { return s.id }

func (s *Switch) Peers() []peer.AddrInfo {
	if n := s.current.Load(); n != nil {
		return n.Peers()
	}
	return nil
}

// AddrInfo has no addresses while the network is off.
func (s *Switch) AddrInfo() peer.AddrInfo {
	if n := s.current.Load(); n != nil {
		return n.AddrInfo()
	}
	return peer.AddrInfo{ID: s.id}
}

func (s *Switch) RegisterProtocol(p sdk.Protocol) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.protocols = append(s.protocols, p)
	if n := s.current.Load(); n != nil {
		n.RegisterProtocol(p)
	}
}

func (s *Switch) Emit(e sdk.Event) {
	if s.cfg.EmitFn != nil {
		s.cfg.EmitFn(e)
	}
}

func (s *Switch) PublishProfile(ctx context.Context, profile *goamppb.TasteProfile) error {
	if n := s.current.Load(); n != nil {
		return n.PublishProfile(ctx, profile)
	}
	return ErrOffline
}

// ProvideContent keeps the track; without a network it is announced later,
// when sharing starts.
func (s *Switch) ProvideContent(ctx context.Context, trackID string, data []byte) error {
	if n := s.current.Load(); n != nil {
		return n.ProvideContent(ctx, trackID, data)
	}
	if s.cfg.Archive == nil {
		return errors.New("no archive configured")
	}
	return s.cfg.Archive.Store(ctx, trackID, data)
}

func (s *Switch) GetContent(ctx context.Context, trackID string) ([]byte, error) {
	if n := s.current.Load(); n != nil {
		return n.GetContent(ctx, trackID)
	}
	if s.cfg.Archive != nil {
		if data, err := s.cfg.Archive.Retrieve(ctx, trackID); err == nil && len(data) > 0 {
			return data, nil
		}
	}
	return nil, ErrOffline
}

// SetSharing is remembered for the next time the network goes on.
func (s *Switch) SetSharing(on bool) {
	s.serving.Lock()
	defer s.serving.Unlock()
	s.sharing = on
	if n := s.current.Load(); n != nil {
		n.SetSharing(on)
	}
}
