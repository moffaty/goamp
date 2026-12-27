package node

import "github.com/libp2p/go-libp2p/core/host"

// AnyAddr lets two nodes of one computer meet over the "internet".
func AnyAddr(cfg Config) Config {
	cfg.anyAddr = true
	return cfg
}

func (n *P2PNode) Host() host.Host { return n.host }

// Online is the internet half, nil while it is off.
func (s *Switch) Online() *P2PNode { return s.online.Load() }

var (
	SavePeers = savePeers
	LoadPeers = loadPeers
	KeptPort  = keptPort
	Nearby    = nearby
)
