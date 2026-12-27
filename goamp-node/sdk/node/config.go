package node

import (
	"cmp"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/content"
	"github.com/libp2p/go-libp2p/core/crypto"
	"github.com/libp2p/go-libp2p/core/peer"
)

// Config holds all construction options for a P2PNode.
type Config struct {
	// PrivKey is the node's persistent identity key.
	// If nil, a fresh ephemeral key is generated (useful in tests).
	PrivKey crypto.PrivKey

	// ListenAddr is a multiaddr string, e.g. "/ip4/0.0.0.0/tcp/0".
	// Defaults to "/ip4/0.0.0.0/tcp/0" when empty.
	ListenAddr string

	// Bootstrap peers to connect to on Start (optional).
	Bootstrap []peer.AddrInfo

	// Entry are the peers to enter the internet through, the public ones of
	// IPFS when nil.
	Entry []peer.AddrInfo

	// InternetListen is ListenAddr for the internet; empty takes the kept port
	// on every interface, over TCP and QUIC.
	InternetListen string

	// PeersFile keeps the internet peers met before (optional).
	PeersFile string

	// PortFile keeps the port for the internet (optional).
	PortFile string

	// anyAddr lets tests meet over the internet inside one computer.
	anyAddr bool

	// retryAfter is a shorter wait in tests before telling again what the table
	// did not take.
	retryAfter time.Duration

	// Catalog is used by the catalog stream protocol handler (optional).
	Catalog sdk.Catalog

	// Archive is used by the content stream protocol to serve track audio (optional).
	Archive sdk.Archive

	// Library is what the transfer protocol serves (optional).
	Library *content.Library

	// Profiles receives incoming taste profiles published via GossipSub (optional).
	Profiles sdk.ProfileAggregator

	// EmitFn is called for every node event (optional).
	EmitFn func(sdk.Event)
}

func (c Config) retry() time.Duration { return cmp.Or(c.retryAfter, provideTime) }
