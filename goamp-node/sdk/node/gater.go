package node

import (
	"net"

	"github.com/libp2p/go-libp2p/core/control"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	ma "github.com/multiformats/go-multiaddr"
	manet "github.com/multiformats/go-multiaddr/net"
)

// gater refuses addresses that are not of the half of the network it guards.
type gater struct {
	// allow is asked before dialing.
	allow func(ma.Multiaddr) bool
	// accept is asked about who comes, nil lets everybody in.
	accept func(ma.Multiaddr) bool
}

func (g gater) InterceptPeerDial(peer.ID) bool                   { return true }
func (g gater) InterceptAddrDial(_ peer.ID, a ma.Multiaddr) bool { return g.allow(a) }
func (g gater) InterceptAccept(c network.ConnMultiaddrs) bool {
	return g.accept == nil || g.accept(c.RemoteMultiaddr())
}
func (g gater) InterceptSecured(network.Direction, peer.ID, network.ConnMultiaddrs) bool { return true }
func (g gater) InterceptUpgraded(network.Conn) (bool, control.DisconnectReason)          { return true, 0 }

// nearby tells an address in the local network: a private one, or one next to
// ours, as some networks give public addresses to everybody in them. What was
// allowed for the local network is not for others, also when this computer has
// no router before it.
func nearby(a ma.Multiaddr) bool {
	if relayed(a) {
		return false
	}
	ip, err := manet.ToIP(a)
	if err != nil {
		return false
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() {
		return true
	}
	ours, err := net.InterfaceAddrs()
	if err != nil {
		return false
	}
	for _, o := range ours {
		if n, ok := o.(*net.IPNet); ok && n.Contains(ip) {
			return true
		}
	}
	return false
}
