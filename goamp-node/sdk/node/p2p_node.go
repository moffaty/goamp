package node

import (
	"context"
	"math/rand/v2"
	"sync"
	"sync/atomic"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/libp2p/go-libp2p"
	dht "github.com/libp2p/go-libp2p-kad-dht"
	pubsub "github.com/libp2p/go-libp2p-pubsub"
	"github.com/libp2p/go-libp2p/core/host"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	libp2pprotocol "github.com/libp2p/go-libp2p/core/protocol"
	"github.com/libp2p/go-libp2p/p2p/discovery/mdns"
	"github.com/libp2p/go-libp2p/p2p/net/swarm"
)

// P2PNode is the Plan 2 libp2p-backed node implementation.
type P2PNode struct {
	cfg      Config
	host     host.Host
	kadDHT   *dht.IpfsDHT
	ps       *pubsub.PubSub
	topic    *pubsub.Topic
	sub      *pubsub.Subscription
	mdns     mdns.Service
	cancel   context.CancelFunc
	stopOnce sync.Once
	serving  serving
	// slots are for whole tracks of the old protocol, pieces and asks for the
	// new one, where descriptions have a part of the line for themselves.
	slots, pieces, asks *slots
	upload, answers     pace
	// internet: this half meets strangers (internet.go), not the local network.
	internet bool
	// table is kadDHT for those who may ask before it is there.
	table atomic.Pointer[dht.IpfsDHT]
	// shared wakes announceLoop when sharing goes on.
	shared chan struct{}
}

// New creates a P2PNode for the local network. Call Start to connect to the network.
func New(ctx context.Context, cfg Config) (*P2PNode, error) {
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = "/ip4/0.0.0.0/tcp/0"
	}
	opts := []libp2p.Option{libp2p.ListenAddrStrings(cfg.ListenAddr), libp2p.ConnectionGater(gater{allow: nearby, accept: nearby})}
	if cfg.PrivKey != nil {
		opts = append(opts, libp2p.Identity(cfg.PrivKey))
	}
	h, err := libp2p.New(opts...)
	if err != nil {
		return nil, err
	}
	n := &P2PNode{cfg: cfg, host: h, shared: make(chan struct{}, 1), slots: newSlots(8, 4),
		pieces: newSlots(8, 4), asks: newSlots(16, 8)}
	n.serving.set(true)
	return n, nil
}

// Start opens the network: for the local one it initialises mDNS discovery, DHT, GossipSub, and the catalog protocol.
func (n *P2PNode) Start(ctx context.Context) error {
	ctx, cancel := context.WithCancel(ctx)
	n.cancel = cancel
	if n.internet {
		if err := n.startInternet(ctx); err != nil {
			cancel()
			return err
		}
		return nil
	}

	// mDNS for local peer discovery.
	n.mdns = mdns.NewMdnsService(n.host, "goamp._tcp", &mdnsNotifee{ctx: ctx, h: n.host})
	if err := n.mdns.Start(); err != nil {
		cancel()
		return err
	}

	// Kademlia DHT.
	if err := n.initDHT(ctx); err != nil {
		cancel()
		return err
	}

	// GossipSub.
	if err := n.initPubSub(ctx); err != nil {
		cancel()
		return err
	}

	// Catalog stream protocol (only if a catalog is provided).
	if n.cfg.Catalog != nil {
		n.registerCatalogProtocol()
	}

	// Content stream protocol (only if an archive is provided).
	if n.cfg.Archive != nil {
		n.registerContentProtocol()
		go n.announceLoop(ctx)
	}

	if n.cfg.Library != nil {
		n.registerTransferProtocol()
		if n.cfg.Archive == nil {
			go n.announceLoop(ctx)
		}
	}

	// Emit peer lifecycle events.
	n.host.Network().Notify(&network.NotifyBundle{
		ConnectedF: func(_ network.Network, _ network.Conn) {
			n.Emit(sdk.Event{Type: sdk.EventPeerConnected})
		},
		DisconnectedF: func(_ network.Network, _ network.Conn) {
			n.Emit(sdk.Event{Type: sdk.EventPeerDisconnected})
		},
	})

	return nil
}

// Stop shuts down the node. Safe to call multiple times.
func (n *P2PNode) Stop() (err error) {
	n.stopOnce.Do(func() {
		n.serving.set(false)
		if n.internet {
			n.savePeers()
		}
		if n.cancel != nil {
			n.cancel()
		}
		// Or it goes on telling the local network about a closed node.
		if n.mdns != nil {
			_ = n.mdns.Close()
		}
		if n.sub != nil {
			n.sub.Cancel()
		}
		if n.topic != nil {
			_ = n.topic.Close()
		}
		if n.kadDHT != nil {
			if e := n.kadDHT.Close(); e != nil {
				err = e
			}
		}
		if e := n.host.Close(); e != nil && err == nil {
			err = e
		}
	})
	return
}

// SetSharing turns serving tracks and the catalog to peers on or off. A new
// node shares; the app turns it off unless the user agreed.
func (n *P2PNode) SetSharing(on bool) {
	if n.serving.set(on) {
		select {
		case n.shared <- struct{}{}:
		default:
		}
	}
}

func (n *P2PNode) ID() peer.ID { return n.host.ID() }

func (n *P2PNode) Peers() []peer.AddrInfo {
	conns := n.host.Network().Conns()
	out := make([]peer.AddrInfo, 0, len(conns))
	seen := make(map[peer.ID]struct{}, len(conns))
	for _, c := range conns {
		id := c.RemotePeer()
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, peer.AddrInfo{ID: id})
	}
	return out
}

// AddrInfo returns the node's peer ID and listen addresses.
func (n *P2PNode) AddrInfo() peer.AddrInfo {
	return peer.AddrInfo{ID: n.host.ID(), Addrs: n.host.Addrs()}
}

// Connect dials a peer directly. Used in tests to bypass mDNS discovery.
func (n *P2PNode) Connect(ctx context.Context, p peer.AddrInfo) error {
	return n.host.Connect(ctx, p)
}

// TopicPeers returns the peer IDs currently in the GossipSub mesh for topicName.
// Used in tests to wait for mesh formation before publishing.
func (n *P2PNode) TopicPeers(topicName string) []peer.ID {
	if n.ps == nil {
		return nil
	}
	return n.ps.ListPeers(topicName)
}

func (n *P2PNode) RegisterProtocol(p sdk.Protocol) {
	n.host.SetStreamHandler(libp2pprotocol.ID(p.ID()), p.Handle)
}

func (n *P2PNode) Emit(event sdk.Event) {
	if n.cfg.EmitFn != nil {
		n.cfg.EmitFn(event)
	}
}

// mdnsNotifee connects to peers discovered via mDNS.
type mdnsNotifee struct {
	ctx context.Context
	h   host.Host
}

// HandlePeerFound is told of a neighbour once. Both find each other at the same
// moment, and two calls that meet halfway break each other, so it tries again.
func (m *mdnsNotifee) HandlePeerFound(p peer.AddrInfo) {
	go func() {
		for i := range 6 {
			if m.h.Connect(m.ctx, p) == nil || m.ctx.Err() != nil {
				return
			}
			if s, ok := m.h.Network().(*swarm.Swarm); ok {
				s.Backoff().Clear(p.ID) // else the next calls are not even made
			}
			// By chance, or they would meet again.
			pause(m.ctx, time.Duration(i+1)*(200*time.Millisecond+rand.N(time.Second)))
		}
	}()
}
