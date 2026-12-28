package node

import (
	"context"
	"errors"
	"io"
	"sync/atomic"
	"time"

	"github.com/goamp/sdk/sdk/content"
	"github.com/libp2p/go-libp2p/core/host"
	"github.com/libp2p/go-libp2p/core/peer"
)

// AnyAddr lets two nodes of one computer meet over the "internet".
func AnyAddr(cfg Config) Config {
	cfg.anyAddr = true
	cfg.retryAfter = 2 * time.Second
	return cfg
}

func (n *P2PNode) Host() host.Host { return n.host }

// MayDial is asked with the rules for the real internet.
var MayDial = (&P2PNode{}).mayDial

// Online is the internet half, nil while it is off.
func (s *Switch) Online() *P2PNode { return s.online.Load() }

var (
	SavePeers = savePeers
	LoadPeers = loadPeers
	KeptPort  = keptPort
	Nearby    = nearby
	Way       = way
	TrackCID  = trackCID
)

// Take gets the first file under key from one peer, nil when it has none.
func (n *P2PNode) Take(ctx context.Context, id peer.ID, key string) ([]byte, error) {
	t, err := n.talkTo(ctx, id)
	if err != nil {
		return nil, err
	}
	defer t.close()
	a, _, err := t.ask(question{Op: "find", Key: key}, 0)
	if errors.Is(err, errNotHeld) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	m, err := t.manifest(a.Files[0])
	if err != nil {
		return nil, err
	}
	var out []byte
	for i := range m.Hashes {
		data, err := t.chunk(m, a.Files[0], i)
		if err != nil {
			return nil, err
		}
		out = append(out, data...)
	}
	return out, nil
}

// Fetch downloads from the given peers.
func (n *P2PNode) Fetch(ctx context.Context, m *content.Manifest, ids []peer.ID, path string, progress func(done, total int64), lied func(peer.ID)) error {
	var half atomic.Pointer[P2PNode]
	half.Store(n)
	var from []source
	for _, id := range ids {
		from = append(from, source{half: &half, id: id})
	}
	return fetch(ctx, m.ID(), m, from, path, progress, lied, nil)
}

// Say and Hear are the raw protocol, for peers that do not keep to it.
func Say(w io.Writer, op, what string, i int) error {
	return writeFrame(w, question{Op: op, Key: what, File: what, I: i}, nil)
}

func Hear(r io.Reader) (status string, size int, err error) {
	var a answer
	err = readFrame(r, maxQuestion, &a)
	return a.Status, a.Size, err
}

type (
	Question = question
	Answer   = answer
)

func HearQuestion(r io.Reader) (q Question, err error) { return q, readFrame(r, maxQuestion, &q) }

func SayAnswer(w io.Writer, a Answer, body []byte) error { return writeFrame(w, a, body) }

// Pace is the upload limit.
func Pace(speed int) func(context.Context, int) error { return (&pace{speed: speed}).wait }
