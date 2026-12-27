package node

import (
	"encoding/json"
	"os"

	"github.com/libp2p/go-libp2p/core/peer"
	ma "github.com/multiformats/go-multiaddr"
)

// maxPeersKept is plenty: one that answers is enough to get in.
const maxPeersKept = 50

// savePeers writes each peer as one address with its number.
func savePeers(path string, ps []peer.AddrInfo) error {
	if len(ps) > maxPeersKept {
		ps = ps[:maxPeersKept]
	}
	texts := []string{}
	for i := range ps {
		as, err := peer.AddrInfoToP2pAddrs(&ps[i])
		if err != nil {
			return err
		}
		for _, a := range as {
			texts = append(texts, a.String())
		}
	}
	b, err := json.Marshal(texts)
	if err != nil {
		return err
	}
	if err := os.WriteFile(path+".new", b, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".new", path)
}

// loadPeers skips what it cannot read: the well-known entry points are there
// anyway.
func loadPeers(path string) []peer.AddrInfo {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var texts []string
	if json.Unmarshal(b, &texts) != nil {
		return nil
	}
	var as []ma.Multiaddr
	for _, t := range texts {
		a, err := ma.NewMultiaddr(t)
		if err != nil {
			continue
		}
		if _, err := peer.AddrInfoFromP2pAddr(a); err == nil {
			as = append(as, a)
		}
	}
	ps, err := peer.AddrInfosFromP2pAddrs(as...)
	if err != nil {
		return nil
	}
	return ps[:min(len(ps), maxPeersKept)]
}
