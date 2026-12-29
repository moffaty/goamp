package node

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"

	"github.com/goamp/sdk/sdk/content"
	"github.com/libp2p/go-libp2p/core/network"
	"github.com/libp2p/go-libp2p/core/peer"
)

// TransferProtocolID passes described files in pieces. A question is a frame
// (4 bytes of length and JSON), an answer is a frame and then the bytes it
// tells of. One stream takes many questions.
const TransferProtocolID = "/goamp/content/2.0"

const (
	maxQuestion = 8 << 10
	maxFound    = 5
	// pieceTime is for one piece to go through, also with a slow line.
	pieceTime = 45 * time.Second
	// idleTime is how long the server waits for the next question. The answer
	// before may still be on its way.
	idleTime = pieceTime + 30*time.Second
	// askTime is for all questions about what a peer has.
	askTime = 10 * time.Second
	// answerCost is what an answer costs besides its bytes.
	answerCost = 512
	// uploadSpeed is 5 Mbit/s, until another one is chosen: sharing must not
	// take the whole line.
	uploadSpeed = 5_000_000 / 8
)

const (
	statusOK   = "ok"
	statusNone = "none"
	statusBusy = "busy"
)

type question struct {
	Op   string `json:"op"` // find, manifest, chunk
	Key  string `json:"key,omitempty"`
	File string `json:"file,omitempty"`
	I    int    `json:"i,omitempty"`
}

type answer struct {
	Status string   `json:"status"`
	Files  []string `json:"files,omitempty"`
	Size   int      `json:"size,omitempty"`
}

func writeFrame(w io.Writer, v any, body []byte) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	out := binary.BigEndian.AppendUint32(make([]byte, 0, 4+len(b)+len(body)), uint32(len(b)))
	_, err = w.Write(append(append(out, b...), body...))
	return err
}

func readFrame(r io.Reader, limit uint32, v any) error {
	var size [4]byte
	if _, err := io.ReadFull(r, size[:]); err != nil {
		return err
	}
	n := binary.BigEndian.Uint32(size[:])
	if n > limit {
		return fmt.Errorf("a frame of %d bytes", n)
	}
	b := make([]byte, n)
	if _, err := io.ReadFull(r, b); err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

// pace keeps the upload under a speed, for all peers together.
type pace struct {
	mu    sync.Mutex
	speed int // bytes a second, 0 is as fast as it goes
	free  time.Time
}

func (p *pace) set(speed int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.speed = speed
}

// setUpload shares the speed between pieces and other answers, so that
// questions do not wait behind music. 0 is no limit.
func (n *P2PNode) setUpload(speed int) {
	n.upload.set(speed * 7 / 8)
	n.answers.set(speed / 8)
}

func (p *pace) wait(ctx context.Context, n int) error {
	p.mu.Lock()
	if p.speed == 0 {
		p.mu.Unlock()
		return ctx.Err()
	}
	now := time.Now()
	if p.free.Before(now) {
		p.free = now
	}
	at := p.free
	p.free = at.Add(time.Duration(n) * time.Second / time.Duration(p.speed))
	p.mu.Unlock()
	select {
	case <-time.After(time.Until(at)):
		return ctx.Err()
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (n *P2PNode) registerTransferProtocol() {
	n.host.SetStreamHandler(TransferProtocolID, func(s network.Stream) {
		defer s.Close()
		if relayed(s.Conn().RemoteMultiaddr()) {
			_ = s.Reset() // somebody else's computer is not for music
			return
		}
		now := n.serving.now()
		if now.Err() == nil {
			defer context.AfterFunc(now, func() { _ = s.Reset() })()
		}
		if n.answerAll(now, s) != nil {
			_ = s.Reset()
		}
	})
}

// answerAll ends with nil when the peer has no more questions.
func (n *P2PNode) answerAll(now context.Context, s network.Stream) error {
	from := origin(s.Conn())
	held, release := false, func() {}
	defer func() { release() }()
	for {
		var q question
		_ = s.SetReadDeadline(time.Now().Add(idleTime))
		if err := readFrame(s, maxQuestion, &q); err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
		// A place is for one answer: whoever only holds a stream keeps nobody out.
		places, line := n.asks, &n.answers
		if q.Op == "chunk" {
			places, line = n.pieces, &n.upload
		}
		free := places.take(from)
		if free == nil {
			pause(now, 200*time.Millisecond) // who asks without a pause waits here
			_ = s.SetWriteDeadline(time.Now().Add(pieceTime))
			if err := writeFrame(s, answer{Status: statusBusy}, nil); err != nil {
				return err
			}
			continue
		}
		err := func() error {
			defer free()
			a, body := answer{Status: statusNone}, []byte(nil)
			if now.Err() == nil { // else the same answer as for what is not there
				a, body = n.answer(q)
				if err := line.wait(now, len(body)+answerCost); err != nil {
					return err
				}
			}
			if q.Op == "chunk" && body != nil && !held {
				held = true
				release = n.hold(s.Conn().RemotePeer())
			}
			a.Size = len(body)
			_ = s.SetWriteDeadline(time.Now().Add(pieceTime))
			return writeFrame(s, a, body)
		}()
		if err != nil {
			return err
		}
	}
}

func (n *P2PNode) answer(q question) (answer, []byte) {
	switch q.Op {
	case "find":
		if ids := n.cfg.Library.ByKey(q.Key); len(ids) > 0 {
			return answer{Status: statusOK, Files: ids[:min(len(ids), maxFound)]}, nil
		}
	case "manifest":
		if body := n.cfg.Library.Manifest(q.File); body != nil {
			return answer{Status: statusOK}, body
		}
	case "chunk":
		if body, err := n.cfg.Library.ReadChunk(q.File, q.I); err == nil {
			return answer{Status: statusOK}, body
		}
	}
	return answer{Status: statusNone}, nil
}

var (
	errNotHeld = errors.New("the peer does not have it")
	errBusy    = errors.New("the peer is busy")
	// errLies: a peer that sent something else than it told is not asked again.
	errLies = errors.New("the peer sent something wrong")
)

// talk is a stream of questions to one peer.
type talk struct {
	s     network.Stream
	close func()
	// until is the end of the patience with this peer, when there is one.
	until time.Time
}

func (n *P2PNode) talkTo(ctx context.Context, id peer.ID) (_ *talk, err error) {
	release := n.hold(id)
	defer func() {
		if err != nil {
			release()
			if errors.Is(err, ErrRelayOnly) {
				n.letGo(id)
			}
		}
	}()
	if n.internet {
		if err := n.direct(ctx, id); err != nil {
			return nil, fmt.Errorf("reach the peer: %w", err)
		}
	}
	s, err := n.host.NewStream(ctx, id, TransferProtocolID)
	if err != nil {
		return nil, fmt.Errorf("open stream: %w", err)
	}
	if relayed(s.Conn().RemoteMultiaddr()) {
		_ = s.Reset()
		return nil, ErrRelayOnly // the direct way was lost meanwhile
	}
	stop := context.AfterFunc(ctx, func() { _ = s.Reset() })
	return &talk{s: s, close: sync.OnceFunc(func() {
		stop()
		_ = s.Close()
		release()
	})}, nil
}

// ask takes an answer of at most limit bytes after the frame.
func (t *talk) ask(q question, limit int) (answer, []byte, error) {
	end := time.Now().Add(pieceTime)
	if !t.until.IsZero() && t.until.Before(end) {
		end = t.until
	}
	_ = t.s.SetDeadline(end)
	var a answer
	if err := writeFrame(t.s, q, nil); err != nil {
		return a, nil, err
	}
	if err := readFrame(t.s, maxQuestion, &a); err != nil {
		return a, nil, err
	}
	switch a.Status {
	case statusOK:
	case statusBusy:
		return a, nil, errBusy
	default:
		return a, nil, errNotHeld
	}
	if a.Size < 0 || a.Size > limit {
		_ = t.s.Reset()
		return a, nil, errLies
	}
	body := make([]byte, a.Size)
	_, err := io.ReadFull(t.s, body)
	return a, body, err
}

// askAgain waits a little for a busy peer.
func (t *talk) askAgain(q question, limit int) (answer, []byte, error) {
	for {
		a, body, err := t.ask(q, limit)
		if !errors.Is(err, errBusy) || time.Now().After(t.until) {
			return a, body, err
		}
		time.Sleep(200 * time.Millisecond)
	}
}

func (t *talk) manifest(file string) (*content.Manifest, error) {
	_, raw, err := t.askAgain(question{Op: "manifest", File: file}, content.MaxManifest)
	if err != nil {
		return nil, err
	}
	m, err := content.Parse(raw, file)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errLies, err)
	}
	return m, nil
}

func (t *talk) chunk(m *content.Manifest, file string, i int) ([]byte, error) {
	_, data, err := t.ask(question{Op: "chunk", File: file, I: i}, m.Len(i))
	if err != nil {
		return nil, err
	}
	if !m.Right(i, data) {
		return nil, errLies
	}
	return data, nil
}
