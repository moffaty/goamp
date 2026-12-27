package node

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"

	"github.com/libp2p/go-libp2p/core/peer"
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

// slots limits how many tracks are given at once: each one is in memory whole.
type slots struct {
	mu        sync.Mutex
	all, each int
	taken     map[peer.ID]int
	total     int
}

func newSlots(all, each int) *slots {
	return &slots{all: all, each: each, taken: map[peer.ID]int{}}
}

// take gives nil when the node or this peer has enough already.
func (s *slots) take(id peer.ID) (free func()) {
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

var exchanges atomic.Uint64

// hold keeps the connection to a peer while a track goes through it: with many
// peers around the connection manager would close it. Every exchange has a mark
// of its own, or the end of one would let go of another.
func (n *P2PNode) hold(id peer.ID) (release func()) {
	mark := fmt.Sprintf("track-%d", exchanges.Add(1))
	n.host.ConnManager().Protect(id, mark)
	return func() { n.host.ConnManager().Unprotect(id, mark) }
}
