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
	ma "github.com/multiformats/go-multiaddr"
)

// ErrOffline is the answer to anything that needs peers while the network is off.
var ErrOffline = sdk.ErrOffline

// Switch is a node whose network goes on and off while it runs. It starts off:
// no port is open and nobody is looked for until SetNetwork. The local network
// and the internet are two halves that know nothing of each other, so what was
// allowed for one cannot reach the other.
type Switch struct {
	cfg Config
	id  peer.ID
	// serving is held while sharing is remembered and applied, so that an old
	// answer never lands after a newer one.
	serving sync.Mutex
	// sharing is where tracks are served.
	sharing sdk.Network
	// upload is the speed for the internet, in bytes a second.
	upload int
	// current is nil while the local network is off, online while the internet is.
	current atomic.Pointer[P2PNode]
	online  atomic.Pointer[P2PNode]

	finds finds

	mu        sync.Mutex // held while the network changes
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
	return &Switch{cfg: cfg, id: id, upload: uploadSpeed}, nil
}

// SetNetwork opens or closes the network. Asking for what is already there
// changes nothing.
func (s *Switch) SetNetwork(want sdk.Network) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped {
		return errors.New("the node is stopped")
	}
	// Off first: that must not wait for the other half to open.
	var errs []error
	if !want.LAN {
		errs = append(errs, s.closeHalf(&s.current))
	}
	if !want.Internet {
		errs = append(errs, s.closeHalf(&s.online))
	}
	if want.LAN && s.current.Load() == nil {
		errs = append(errs, s.openLAN())
	}
	if want.Internet && s.online.Load() == nil {
		errs = append(errs, s.openInternet())
	}
	return errors.Join(errs...)
}

func (s *Switch) openLAN() error {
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
	n.SetSharing(false)
	if err := n.Start(ctx); err != nil {
		_ = n.Stop()
		return err
	}
	s.serving.Lock()
	defer s.serving.Unlock()
	s.current.Store(n)
	n.SetSharing(s.sharing.LAN)
	return nil
}

func (s *Switch) openInternet() error {
	cfg := s.cfg
	cfg.ListenAddr = s.cfg.InternetListen
	n, err := NewInternet(cfg)
	if err != nil {
		return err
	}
	if err := n.Start(context.Background()); err != nil {
		_ = n.Stop()
		return err
	}
	s.serving.Lock()
	defer s.serving.Unlock()
	s.online.Store(n)
	n.setUpload(s.upload)
	n.SetSharing(s.sharing.Internet)
	return nil
}

// closeHalf is called with mu held.
func (s *Switch) closeHalf(half *atomic.Pointer[P2PNode]) error {
	if n := half.Swap(nil); n != nil {
		return n.Stop()
	}
	return nil
}

// Network tells what is on now.
func (s *Switch) Network() sdk.Network {
	return sdk.Network{LAN: s.current.Load() != nil, Internet: s.online.Load() != nil}
}

// Start does nothing: the network waits for SetNetwork.
func (s *Switch) Start(context.Context) error { return nil }

// Stop closes the network for good.
func (s *Switch) Stop() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopped = true
	return errors.Join(s.closeHalf(&s.current), s.closeHalf(&s.online))
}

func (s *Switch) ID() peer.ID { return s.id }

// Peers are those in the local network. In the internet the node talks to
// strangers who keep the table, mostly not users of GOAMP.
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

// InternetAddrs is where others come from the internet, empty until known.
func (s *Switch) InternetAddrs() []ma.Multiaddr {
	if n := s.online.Load(); n != nil {
		return n.host.Addrs()
	}
	return nil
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

// ProvideContent keeps the track for the local network; without a network it is announced later,
// when sharing starts.
func (s *Switch) ProvideContent(ctx context.Context, trackID string, data []byte) error {
	if s.cfg.Archive == nil {
		return errors.New("no archive configured")
	}
	if err := s.cfg.Archive.Store(ctx, trackID, data); err != nil {
		return fmt.Errorf("archive store: %w", err)
	}
	if n := s.current.Load(); n != nil {
		return n.Announce(ctx, trackID)
	}
	return nil
}

// GetContent asks the local network only: in the internet strangers would see
// every track that is played.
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
	s.sharing.LAN = on
	if n := s.current.Load(); n != nil {
		n.SetSharing(on)
	}
}

// SetInternetSharing is remembered as well.
func (s *Switch) SetInternetSharing(on bool) {
	s.serving.Lock()
	defer s.serving.Unlock()
	s.sharing.Internet = on
	if n := s.online.Load(); n != nil {
		n.SetSharing(on)
	}
}

// SetUploadSpeed limits what is given over the internet, in bytes a second for
// all peers together. 0 is no limit. The local network has none.
func (s *Switch) SetUploadSpeed(speed int) {
	s.serving.Lock()
	defer s.serving.Unlock()
	s.upload = max(speed, 0)
	if n := s.online.Load(); n != nil {
		n.setUpload(s.upload)
	}
}
