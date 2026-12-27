package node

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/content"
	"github.com/libp2p/go-libp2p/core/peer"
	"github.com/libp2p/go-libp2p/core/protocol"
	"github.com/multiformats/go-multistream"
)

const (
	// atOnce is how many peers give pieces of one file at the same time.
	atOnce = 4
	// askAtOnce is how many peers are asked what they have.
	askAtOnce = 8
	maxPeers  = 20
	// busyTime is how long a busy peer is waited for.
	busyTime  = 2 * time.Minute
	busyPause = 2 * time.Second
	// found files are remembered for a while, to download them by number.
	foundTime = time.Hour
	maxKept   = 500
)

// source is a peer met in one of the two halves.
type source struct {
	n  *P2PNode
	id peer.ID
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
}

func (f *finds) lied(id peer.ID) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.liars == nil {
		f.liars = map[peer.ID]bool{}
	}
	f.liars[id] = true
}

func (f *finds) isLiar(id peer.ID) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.liars[id]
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
	id, err := s.cfg.Library.Add(f.Path, content.Manifest{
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
func (s *Switch) Unshare(file string) {
	if s.cfg.Library != nil {
		s.cfg.Library.Remove(file)
	}
}

// Lookup asks both halves, as far as they are on, who has files under these
// keys. It is told what is looked for, so it is only for what the user asked.
func (s *Switch) Lookup(ctx context.Context, keys []string) (sdk.Found, error) {
	var halves []*P2PNode
	for _, h := range []*P2PNode{s.current.Load(), s.online.Load()} {
		if h != nil {
			halves = append(halves, h)
		}
	}
	if len(halves) == 0 {
		return sdk.Found{}, ErrOffline
	}
	var mu sync.Mutex
	files := map[string]*found{}
	missed := map[peer.ID]bool{}
	reached := map[peer.ID]bool{}
	places := make(chan struct{}, askAtOnce)
	var wg sync.WaitGroup
	for _, h := range halves {
		wg.Go(func() {
			for _, id := range h.providers(ctx, keys) {
				if s.finds.isLiar(id) {
					continue
				}
				wg.Go(func() {
					places <- struct{}{}
					defer func() { <-places }()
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
					} else {
						reached[id] = true
					}
					for file, m := range got {
						if files[file] == nil {
							files[file] = &found{m: m, at: time.Now()}
						}
						files[file].from = append(files[file].from, source{h, id})
					}
				})
			}
		})
	}
	wg.Wait()
	s.finds.keep(files)
	out := sdk.Found{Offers: []sdk.Offer{}}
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

func (n *P2PNode) providers(ctx context.Context, keys []string) []peer.ID {
	var mu sync.Mutex
	var out []peer.ID
	seen := map[peer.ID]bool{n.host.ID(): true}
	var wg sync.WaitGroup
	for _, k := range keys {
		wg.Go(func() {
			ids, _ := n.FindProviders(ctx, k)
			mu.Lock()
			defer mu.Unlock()
			for _, id := range ids {
				if !seen[id] && len(out) < maxPeers {
					seen[id] = true
					out = append(out, id)
				}
			}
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
	out := map[string]*content.Manifest{}
	for _, k := range keys {
		a, _, err := t.ask(question{Op: "find", Key: k}, 0)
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
	return fetch(ctx, file, f.m, f.from, path, progress, s.finds.lied)
}

func fetch(ctx context.Context, file string, m *content.Manifest, from []source, path string,
	progress func(done, total int64), lied func(peer.ID)) error {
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
	queue := make(chan source, len(from))
	for _, src := range from {
		queue <- src
	}
	close(queue)
	var wg sync.WaitGroup
	for range min(atOnce, len(from)) {
		wg.Go(func() {
			for src := range queue {
				if w.finished() || ctx.Err() != nil {
					return
				}
				err := w.from(ctx, src, file, m, func(i int, data []byte) error {
					_, err := f.WriteAt(data, int64(i)*content.Chunk)
					if err != nil {
						cancel(fmt.Errorf("write the file: %w", err))
					}
					return err
				})
				if errors.Is(err, errLies) {
					lied(src.id)
				}
				w.fail(err)
			}
		})
	}
	wg.Wait()
	if !w.finished() {
		if ctx.Err() != nil {
			return context.Cause(ctx)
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
func (w *work) from(ctx context.Context, src source, file string, m *content.Manifest, save func(int, []byte) error) error {
	var t *talk
	defer func() {
		if t != nil {
			t.close()
		}
	}()
	var busy time.Time
	tries := 0
	for ctx.Err() == nil && !w.finished() {
		i, ok := w.take()
		if !ok {
			// Another peer has the last pieces and may still fail.
			pause(ctx, 100*time.Millisecond)
			continue
		}
		err := error(nil)
		if t == nil {
			t, err = src.n.talkTo(ctx, src.id)
		}
		var data []byte
		if err == nil {
			data, err = t.chunk(m, file, i)
		}
		if err == nil {
			err = save(i, data)
			if err == nil {
				w.got(len(data))
				busy, tries = time.Time{}, 0
				continue
			}
			w.back(i)
			return err
		}
		w.back(i)
		switch {
		case errors.Is(err, errBusy):
			if busy.IsZero() {
				busy = time.Now()
			} else if time.Since(busy) > busyTime {
				return err
			}
			pause(ctx, busyPause)
		case errors.Is(err, errLies), errors.Is(err, errNotHeld), errors.Is(err, ErrRelayOnly):
			return err
		default:
			if t != nil {
				t.close()
				t = nil
			}
			if tries++; tries == 3 {
				return err
			}
			pause(ctx, time.Second)
		}
	}
	return ctx.Err()
}

func pause(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}
