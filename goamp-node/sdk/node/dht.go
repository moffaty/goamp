package node

import (
	"context"
	"time"

	"github.com/ipfs/go-cid"
	dht "github.com/libp2p/go-libp2p-kad-dht"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/core/peerstore"
	mh "github.com/multiformats/go-multihash"
)

func (n *P2PNode) initDHT(ctx context.Context) error {
	var err error
	n.kadDHT, err = dht.New(ctx, n.host, dht.Mode(dht.ModeServer))
	if err != nil {
		return err
	}
	// Bootstrap starts the background routing table refresh.
	// Errors here are non-fatal when no bootstrap peers are configured.
	_ = n.kadDHT.Bootstrap(ctx)

	for _, p := range n.cfg.Bootstrap {
		_ = n.host.Connect(ctx, p)
	}
	return nil
}

// trackCID converts a trackID string to a CID using SHA-256.
func trackCID(trackID string) (cid.Cid, error) {
	h, err := mh.Sum([]byte(trackID), mh.SHA2_256, -1)
	if err != nil {
		return cid.Undef, err
	}
	return cid.NewCidV1(cid.Raw, h), nil
}

// announceEvery is well inside the time provider records live.
const announceEvery = 12 * time.Hour

// announceLoop publishes what is held when sharing goes on and then
// again and again: provider records are forgotten, also by a restart.
func (n *P2PNode) announceLoop(ctx context.Context) {
	tick := time.NewTicker(announceEvery)
	defer tick.Stop()
	for {
		n.announceArchive(ctx)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		case <-n.shared:
		}
	}
}

func (n *P2PNode) announceArchive(ctx context.Context) {
	var sums [][]byte
	if held, ok := n.cfg.Archive.(interface{ Hashes() [][]byte }); ok {
		sums = held.Hashes()
	}
	if n.cfg.Library != nil {
		sums = append(sums, n.cfg.Library.Hashes()...)
	}
	for _, sum := range sums {
		if n.serving.now().Err() != nil || ctx.Err() != nil {
			return
		}
		if h, err := mh.Encode(sum, mh.SHA2_256); err == nil {
			_ = n.kadDHT.Provide(ctx, cid.NewCidV1(cid.Raw, h), false)
		}
	}
}

// Announce publishes the node as a provider for trackID in the DHT.
func (n *P2PNode) Announce(ctx context.Context, trackID string) error {
	c, err := trackCID(trackID)
	if err != nil {
		return err
	}
	return n.provide(ctx, c)
}

// FindProviders looks up providers for trackID in the DHT.
// Returns an empty slice (not an error) when no providers are found.
func (n *P2PNode) FindProviders(ctx context.Context, trackID string) ([]peer.ID, error) {
	c, err := trackCID(trackID)
	if err != nil {
		return nil, err
	}
	limit := 5 * time.Second
	if n.internet {
		limit = 20 * time.Second
	}
	tctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()

	ch := n.kadDHT.FindProvidersAsync(tctx, c, 2*maxPeers)
	var providers []peer.ID
	for info := range ch {
		if n.internet {
			n.host.Peerstore().AddAddrs(info.ID, info.Addrs, peerstore.TempAddrTTL)
		}
		providers = append(providers, info.ID)
	}
	return providers, nil
}
