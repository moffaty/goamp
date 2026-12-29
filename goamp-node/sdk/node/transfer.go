package node

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/content"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/core/peerstore"
	"github.com/libp2p/go-libp2p/core/protocol"
	ma "github.com/multiformats/go-multiaddr"
	"github.com/multiformats/go-multistream"
)

const (
	// atOnce is how many peers give pieces of one file at the same time.
	atOnce = 4
	// maxPeers is how many peers of a half are asked what they have, all at
	// once: some never answer.
	maxPeers = 20
	// quietTime is how long a peer that did not answer is asked after others.
	quietTime = 10 * time.Minute
	// busyTime is how long a busy peer is asked again.
	busyTime  = 10 * time.Minute
	busyPause = 2 * time.Second
	// found files are remembered for a while, to download them by number.
	foundTime = time.Hour
	maxKept   = 500
)

// source is a peer met in one of the two halves. The half may be another node
// by the time of the download, one that never heard of the peer.
type source struct {
	half  *atomic.Pointer[P2PNode]
	id    peer.ID
	addrs []ma.Multiaddr
}

func (s source) talk(ctx context.Context) (*talk, error) {
	n := s.half.Load()
	if n == nil {
		return nil, ErrOffline
	}
	n.host.Peerstore().AddAddrs(s.id, s.addrs, peerstore.TempAddrTTL)
	return n.talkTo(ctx, s.id)
}

type found struct {
	m    *content.Manifest
	from []source
	at   time.Time
}

// finds remembers what was found, and who lied.
type finds struct {
	mu    sync.Mutex
	files map[string]*found
	liars map[peer.ID]bool
	quiet map[peer.ID]time.Time
}

func (f *finds) silent(id peer.ID) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.quiet == nil {
		f.quiet = map[peer.ID]time.Time{}
	}
	maps.DeleteFunc(f.quiet, func(_ peer.ID, at time.Time) bool { return time.Since(at) > quietTime })
	f.quiet[id] = time.Now()
}

// choose takes the peers worth asking: from every key in turn, or one with many
// false peers would push out the others.
func (f *finds) choose(byKey [][]peer.ID) []peer.ID {
	f.mu.Lock()
	defer f.mu.Unlock()
	seen := map[peer.ID]bool{}
	var good, quiet []peer.ID
	for i := 0; ; i++ {
		more := false
		for _, ids := range byKey {
			if i >= len(ids) {
				continue
			}
			more = true
			id := ids[i]
			if seen[id] || f.liars[id] {
				continue
			}
			seen[id] = true
			if at, ok := f.quiet[id]; ok && time.Since(at) < quietTime {
				quiet = append(quiet, id)
			} else {
				good = append(good, id)
			}
		}
		if !more {
			all := append(good, quiet...)
			return all[:min(len(all), maxPeers)]
		}
	}
}

func (f *finds) lied(id peer.ID) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.liars == nil {
		f.liars = map[peer.ID]bool{}
	}
	f.liars[id] = true
}

func (f *finds) keep(files map[string]*found) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.files == nil {
		f.files = map[string]*found{}
	}
	for id, one := range f.files {
		if time.Since(one.at) > foundTime || len(f.files) > maxKept {
			delete(f.files, id)
		}
	}
	for id, one := range files {
		f.files[id] = one
	}
}

func (f *finds) get(id string) *found {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.files[id]
}

// Share offers a file to peers, as far as sharing is on.
func (s *Switch) Share(ctx context.Context, f sdk.SharedFile) (string, error) {
	if s.cfg.Library == nil {
		return "", errors.New("no library configured")
	}
	id, err := s.cfg.Library.Add(ctx, f.Path, content.Manifest{
		Artist: f.Artist, Title: f.Title, Duration: f.Duration, Format: f.Format,
	}, f.Keys)
	if err != nil {
		return "", err
	}
	// The internet half sees by itself that the list changed.
	if n := s.current.Load(); n != nil && n.serving.now().Err() == nil {
		for _, k := range append([]string{content.FileKey(id)}, f.Keys...) {
			_ = n.Announce(ctx, k)
		}
	}
	return id, nil
}

// Unshare takes a file back. The file itself stays.
func (s *Switch) Unshare(file string) error {
	if s.cfg.Library == nil {
		return nil
	}
	return s.cfg.Library.Remove(file)
}

// Keep takes back all files but those at paths, and answers which are there.
func (s *Switch) Keep(paths []string) ([]string, error) {
	if s.cfg.Library == nil {
		return []string{}, nil
	}
	return s.cfg.Library.Keep(paths)
}

// Lookup asks both halves, as far as they are on, who has files under these
// keys. It is told what is looked for, so it is only for what the user asked.
func (s *Switch) Lookup(ctx context.Context, keys []string) (sdk.Found, error) {
	if s.Network() == (sdk.Network{}) {
		return sdk.Found{}, ErrOffline
	}
	var mu sync.Mutex
	files := map[string]*found{}
	missed := map[peer.ID]bool{}
	reached := map[peer.ID]bool{}
	var internet atomic.Bool
	var wg sync.WaitGroup
	for _, half := range s.halves() {
		h := half.Load()
		if h == nil {
			continue
		}
		wg.Go(func() {
			if h.internet {
				if !h.ready(ctx) {
					return
				}
				internet.Store(true)
			}
			for _, id := range s.finds.choose(h.providers(ctx, keys)) {
				wg.Go(func() {
					got, err := h.offers(ctx, id, keys)
					if errors.Is(err, errLies) {
						s.finds.lied(id)
						return
					}
					mu.Lock()
					defer mu.Unlock()
					var old multistream.ErrNotSupported[protocol.ID]
					if err != nil && !errors.As(err, &old) {
						missed[id] = true
						s.finds.silent(id)
					} else {
						reached[id] = true
					}
					for file, m := range got {
						if files[file] == nil {
							files[file] = &found{m: m, at: time.Now()}
						}
						files[file].from = append(files[file].from, source{half, id, h.host.Peerstore().Addrs(id)})
					}
				})
			}
		})
	}
	wg.Wait()
	s.finds.keep(files)
	out := sdk.Found{Offers: []sdk.Offer{}, Internet: internet.Load()}
	for file, f := range files {
		out.Offers = append(out.Offers, sdk.Offer{
			File: file, Artist: f.m.Artist, Title: f.m.Title, Duration: f.m.Duration,
			Format: f.m.Format, Size: f.m.Size, Peers: len(f.from),
		})
	}
	for id := range missed {
		if !reached[id] {
			out.Unreachable++
		}
	}
	return out, nil
}

func (s *Switch) halves() []*atomic.Pointer[P2PNode] {
	return []*atomic.Pointer[P2PNode]{&s.current, &s.online}
}

// providers are others who told they have something, for each key.
func (n *P2PNode) providers(ctx context.Context, keys []string) [][]peer.ID {
	out := make([][]peer.ID, len(keys))
	var wg sync.WaitGroup
	for i, k := range keys {
		wg.Go(func() {
			ids, _ := n.FindProviders(ctx, k)
			out[i] = slices.DeleteFunc(ids, func(id peer.ID) bool { return id == n.host.ID() })
		})
	}
	wg.Wait()
	return out
}

// offers are the files of one peer under the keys.
func (n *P2PNode) offers(ctx context.Context, id peer.ID, keys []string) (map[string]*content.Manifest, error) {
	t, err := n.talkTo(ctx, id)
	if err != nil {
		return nil, err
	}
	defer t.close()
	t.until = time.Now().Add(askTime)
	out := map[string]*content.Manifest{}
	for _, k := range keys {
		a, _, err := t.askAgain(question{Op: "find", Key: k}, 0)
		if errors.Is(err, errNotHeld) {
			continue
		}
		if err != nil {
			return out, err
		}
		for _, file := range a.Files[:min(len(a.Files), maxFound)] {
			if out[file] != nil {
				continue
			}
			m, err := t.manifest(file)
			if errors.Is(err, errNotHeld) {
				continue
			}
			if err != nil {
				return out, err
			}
			out[file] = m
		}
	}
	return out, nil
}

// Download gets a file Lookup found and puts it at path. What was got before a
// break stays beside it and is not asked for again.
func (s *Switch) Download(ctx context.Context, file, path string, progress func(done, total int64)) error {
	f := s.finds.get(file)
	if f == nil {
		return errors.New("look the file up first")
	}
	return fetch(ctx, file, f.m, f.from, path, progress, s.finds.lied, func() []source {
		var out []source
		for _, half := range s.halves() {
			if h := half.Load(); h != nil {
				for _, id := range s.finds.choose(h.providers(ctx, []string{content.FileKey(file)})) {
					out = append(out, source{half, id, h.host.Peerstore().Addrs(id)})
				}
			}
		}
		return out
	})
}

// turn is a source that waits to be asked.
type turn struct {
	source
	after time.Time // not before
	busy  time.Time // since when it only answers so
	tries int
}

// line are the sources of a download. One that is busy or failed goes back and
// lets the next one in.
type line struct {
	mu      sync.Mutex
	waiting []*turn
	out     int // being asked now
	gone    map[peer.ID]bool
	more    func() []source // asked once, when nobody is left
}

func (l *line) add(from []source) {
	for _, s := range from {
		if !l.gone[s.id] {
			l.waiting = append(l.waiting, &turn{source: s})
		}
	}
}

// next gives nil and true when it is worth waiting.
func (l *line) next() (*turn, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for i, t := range l.waiting {
		if !t.after.After(time.Now()) {
			l.waiting = slices.Delete(l.waiting, i, i+1)
			l.out++
			return t, true
		}
	}
	if len(l.waiting) > 0 || l.out > 0 {
		return nil, true
	}
	if l.more == nil {
		return nil, false
	}
	more := l.more
	l.more = nil
	l.out++ // the others wait for what comes
	l.mu.Unlock()
	from := more()
	l.mu.Lock()
	l.out--
	l.add(from)
	return nil, true
}

// back decides whether a source that stopped giving is asked again.
func (l *line) back(t *turn, gave bool, err error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.out--
	if gave {
		t.busy, t.tries = time.Time{}, 0
	}
	now := time.Now()
	switch {
	case err == nil:
		return
	case errors.Is(err, errBusy):
		if t.busy.IsZero() {
			t.busy = now
		}
		if now.Sub(t.busy) > busyTime {
			return
		}
		t.after = now.Add(busyPause)
	case errors.Is(err, errLies), errors.Is(err, errNotHeld):
		l.gone[t.id] = true
		return
	case errors.Is(err, ErrRelayOnly):
		return
	default:
		if t.tries++; t.tries == 3 {
			return
		}
		t.after = now.Add(time.Second)
	}
	l.waiting = append(l.waiting, t)
}

func fetch(ctx context.Context, file string, m *content.Manifest, from []source, path string,
	progress func(done, total int64), lied func(peer.ID), more func() []source) error {
	part := path + ".part"
	f, err := os.OpenFile(part, os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	if err := f.Truncate(m.Size); err != nil {
		return err
	}
	w := &work{todo: map[int]bool{}, total: m.Size, progress: progress}
	buf := make([]byte, content.Chunk)
	for i := range m.Hashes {
		data := buf[:m.Len(i)]
		if _, err := f.ReadAt(data, int64(i)*content.Chunk); err == nil && m.Right(i, data) {
			w.done += int64(len(data))
		} else {
			w.todo[i] = true
		}
	}
	w.left = len(w.todo)
	w.tell()

	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	l := &line{gone: map[peer.ID]bool{}, more: more}
	l.add(from)
	save := func(i int, data []byte) error {
		_, err := f.WriteAt(data, int64(i)*content.Chunk)
		if err != nil {
			cancel(fmt.Errorf("write the file: %w", err))
		}
		return err
	}
	var wg sync.WaitGroup
	for range atOnce {
		wg.Go(func() {
			for !w.finished() && ctx.Err() == nil {
				t, wait := l.next()
				if t == nil {
					if !wait {
						return
					}
					pause(ctx, 100*time.Millisecond)
					continue
				}
				gave, err := w.from(ctx, t.source, file, m, save)
				if errors.Is(err, errLies) {
					lied(t.id)
				}
				l.back(t, gave, err)
				w.fail(err)
			}
			if w.finished() {
				cancel(nil) // nobody else need be reached
			}
		})
	}
	wg.Wait()
	if !w.finished() {
		if ctx.Err() != nil {
			return context.Cause(ctx)
		}
		if w.last == nil {
			w.last = errNotHeld
		}
		return fmt.Errorf("nobody has the rest of the file: %w", w.last)
	}
	if err := f.Sync(); err != nil {
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(part, path)
}

// work are the pieces still to get, shared by the peers that give them.
type work struct {
	mu          sync.Mutex
	todo        map[int]bool // not taken by anybody
	left        int          // with those being got now
	done, total int64
	last        error
	progress    func(done, total int64)
}

func (w *work) tell() {
	if w.progress != nil {
		w.progress(w.done, w.total)
	}
}

func (w *work) take() (int, bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for i := range w.todo {
		delete(w.todo, i)
		return i, true
	}
	return 0, false
}

func (w *work) back(i int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.todo[i] = true
}

func (w *work) got(n int) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.left--
	w.done += int64(n)
	w.tell()
}

func (w *work) finished() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.left == 0
}

func (w *work) fail(err error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if err != nil {
		w.last = err
	}
}

// from gets pieces from one peer until there are none or it gives no more.
func (w *work) from(ctx context.Context, src source, file string, m *content.Manifest, save func(int, []byte) error) (gave bool, err error) {
	t, err := src.talk(ctx)
	if err != nil {
		return false, err
	}
	defer t.close()
	for ctx.Err() == nil && !w.finished() {
		i, ok := w.take()
		if !ok {
			// Another peer has the last pieces and may still fail.
			pause(ctx, 100*time.Millisecond)
			continue
		}
		data, err := t.chunk(m, file, i)
		if err == nil {
			err = save(i, data)
		}
		if err != nil {
			w.back(i)
			return gave, err
		}
		w.got(len(data))
		gave = true
	}
	return gave, nil
}

func pause(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}
