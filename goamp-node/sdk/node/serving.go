package node

import (
	"context"
	"fmt"
	"net"
	"sync"
	"sync/atomic"

	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
	manet "github.com/multiformats/go-multiaddr/net"
)

// serving is the time in which peers get tracks. Its end stops what is being
// given at that moment too.
type serving struct {
	mu  sync.Mutex
	ctx context.Context // nil or cancelled: peers get nothing
	end context.CancelFunc
}

// set tells whether serving has just begun.
func (s *serving) set(on bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	was := s.ctx != nil && s.ctx.Err() == nil
	if on == was {
		return false
	}
	if !on {
		s.end()
		return false
	}
	s.ctx, s.end = context.WithCancel(context.Background())
	return true
}

func (s *serving) now() context.Context {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ctx == nil {
		none, cancel := context.WithCancel(context.Background())
		cancel()
		return none
	}
	return s.ctx
}

// slots limits how much is given at once, together and to one asker.
type slots struct {
	mu        sync.Mutex
	all, each int
	taken     map[string]int
	total     int
}

func newSlots(all, each int) *slots {
	return &slots{all: all, each: each, taken: map[string]int{}}
}

// take gives nil when the node or this asker has enough already.
func (s *slots) take(id string) (free func()) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.total >= s.all || s.taken[id] >= s.each {
		return nil
	}
	s.total++
	s.taken[id]++
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.total--
		if s.taken[id]--; s.taken[id] == 0 {
			delete(s.taken, id)
		}
	}
}

// origin tells askers apart by address: a new number costs nothing.
func origin(c network.Conn) string {
	ip, err := manet.ToIP(c.RemoteMultiaddr())
	if err != nil {
		return string(c.RemotePeer())
	}
	if ip.To4() == nil {
		ip = ip.Mask(net.CIDRMask(64, 128)) // a home has all of these
	}
	return ip.String()
}

var exchanges atomic.Uint64

// hold keeps the connection to a peer while a track goes through it: with many
// peers around the connection manager would close it. Every exchange has a mark
// of its own, or the end of one would let go of another.
func (n *P2PNode) hold(id peer.ID) (release func()) {
	mark := fmt.Sprintf("track-%d", exchanges.Add(1))
	n.host.ConnManager().Protect(id, mark)
	return func() { n.host.ConnManager().Unprotect(id, mark) }
}
