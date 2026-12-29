package content

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// Library is the list of shared files. They stay where they are: a file that
// changed or went away is no longer shared.
type Library struct {
	dir string

	mu    sync.Mutex
	files map[string]*entry
	// wanted are the only paths that may be shared, once Keep was told them.
	wanted  map[string]bool
	version uint64
}

// entry is not changed once it is in the list, only replaced.
type entry struct {
	// Places are copies of the same file.
	Places   []place         `json:"places"`
	Keys     []string        `json:"keys"`
	Manifest json.RawMessage `json:"manifest"`

	parsed *Manifest
}

type place struct {
	Path     string    `json:"path"`
	Modified time.Time `json:"modified"`
}

func (e *entry) without(drop func(place) bool) *entry {
	n := *e
	n.Places = slices.DeleteFunc(slices.Clone(e.Places), drop)
	return &n
}

const maxKeys = 10

// FileKey finds others with the same bytes.
func FileKey(id string) string { return "file:" + id }

// Open reads the list kept in dir. What cannot be read is skipped.
func Open(dir string) *Library {
	l := &Library{dir: dir, files: map[string]*entry{}}
	names, _ := filepath.Glob(filepath.Join(dir, "*.json"))
	for _, name := range names {
		b, err := os.ReadFile(name)
		if err != nil {
			continue
		}
		var e entry
		if json.Unmarshal(b, &e) != nil {
			continue
		}
		id := strings.TrimSuffix(filepath.Base(name), ".json")
		if e.parsed, err = Parse(e.Manifest, id); err == nil && len(e.Places) > 0 {
			l.files[id] = &e
		}
	}
	return l
}

// Add shares the file at path under keys. m tells artist, title, duration and
// format, the rest is taken from the file. Once ctx is done it adds nothing.
func (l *Library) Add(ctx context.Context, path string, m Manifest, keys []string) (string, error) {
	if len(keys) > maxKeys {
		return "", fmt.Errorf("%d keys", len(keys))
	}
	m.V, m.Chunk, m.Size, m.Hashes = 1, Chunk, 0, nil
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	before, err := f.Stat()
	if err != nil {
		return "", err
	}
	if !before.Mode().IsRegular() || before.Size() > MaxFile {
		return "", errors.New("not a file to share")
	}
	buf := make([]byte, Chunk)
	for {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		n, err := io.ReadFull(f, buf)
		if n > 0 {
			sum := sha256.Sum256(buf[:n])
			m.Hashes = append(m.Hashes, sum[:])
			m.Size += int64(n)
		}
		if err == io.EOF || errors.Is(err, io.ErrUnexpectedEOF) {
			break
		}
		if err != nil {
			return "", err
		}
	}
	after, err := os.Stat(path)
	if err != nil {
		return "", err
	}
	if m.Size != before.Size() || !same(after, before.Size(), before.ModTime()) {
		return "", errors.New("the file is being changed")
	}
	if err := m.check(); err != nil {
		return "", err
	}
	raw := m.Bytes()
	id := ID(raw)

	l.mu.Lock()
	defer l.mu.Unlock()
	// Taken back while it was read.
	if ctx.Err() != nil {
		return "", ctx.Err()
	}
	if l.wanted != nil && !l.wanted[path] {
		return "", errors.New("the file is not shared any more")
	}
	here := func(p place) bool { return p.Path == path }
	for other, e := range l.files {
		if other != id && slices.ContainsFunc(e.Places, here) {
			if err := l.put(other, e.without(here)); err != nil {
				return "", err
			}
		}
	}
	e := &entry{Manifest: raw, parsed: &m}
	if old := l.files[id]; old != nil {
		e.Keys = old.Keys
		e.Places = old.without(here).Places
	}
	e.Places = append(e.Places, place{Path: path, Modified: before.ModTime()})
	for _, k := range keys {
		if k != "" && len(k) <= 4<<10 && !slices.Contains(e.Keys, k) {
			e.Keys = append(slices.Clone(e.Keys), k)
		}
	}
	return id, l.put(id, e)
}

// put is called with mu held.
func (l *Library) put(id string, e *entry) error {
	if len(e.Places) == 0 {
		return l.drop(id)
	}
	b, err := json.Marshal(e)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(l.dir, 0o700); err != nil {
		return err
	}
	name := l.name(id)
	if err := os.WriteFile(name+".new", b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(name+".new", name); err != nil {
		return err
	}
	l.files[id] = e
	l.version++
	return nil
}

// Keep stops sharing every file that is not in paths, also one that is being
// added now. It answers which of paths are shared already.
func (l *Library) Keep(paths []string) ([]string, error) {
	wanted := make(map[string]bool, len(paths))
	for _, p := range paths {
		wanted[p] = true
	}
	l.mu.Lock()
	l.wanted = wanted
	var failed error
	for id, e := range l.files {
		n := e.without(func(p place) bool { return !wanted[p.Path] })
		if len(n.Places) == len(e.Places) {
			continue
		}
		if err := l.put(id, n); err != nil {
			// Not shared now, whatever the disk says.
			delete(l.files, id)
			l.version++
			failed = err
		}
	}
	ids := make([]string, 0, len(l.files))
	for id := range l.files {
		ids = append(ids, id)
	}
	l.mu.Unlock()
	if failed != nil {
		return nil, failed
	}
	held := []string{}
	for _, id := range ids {
		if e := l.fresh(id); e != nil {
			for _, p := range e.Places {
				held = append(held, p.Path)
			}
		}
	}
	return held, nil
}

func (l *Library) name(id string) string { return filepath.Join(l.dir, id+".json") }

func same(i os.FileInfo, size int64, modified time.Time) bool {
	return i.Size() == size && i.ModTime().Equal(modified)
}

// drop is called with mu held. An error means the file would be shared again
// after a restart.
func (l *Library) drop(id string) error {
	if _, ok := l.files[id]; ok {
		delete(l.files, id)
		l.version++
	}
	err := os.Remove(l.name(id))
	if err == nil || errors.Is(err, os.ErrNotExist) {
		return nil
	}
	// Held by another program: an empty entry is skipped by Open.
	if os.WriteFile(l.name(id), nil, 0o600) == nil {
		return nil
	}
	return fmt.Errorf("forget the file: %w", err)
}

// Remove stops sharing a file. The file itself stays.
func (l *Library) Remove(id string) error {
	if b, err := hex.DecodeString(id); err != nil || len(b) != sha256.Size {
		return errors.New("not a number of a file")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.drop(id)
}

// fresh gives an entry without the places whose file changed or went away, nil
// when none is left. A disk that is away may come back: its files stay.
func (l *Library) fresh(id string) *entry {
	l.mu.Lock()
	e := l.files[id]
	l.mu.Unlock()
	if e == nil {
		return nil
	}
	// Not under the lock: a disk that does not answer must not stop the others.
	gone := map[place]bool{}
	for _, p := range e.Places {
		i, err := os.Stat(p.Path)
		gone[p] = err == nil && !same(i, e.parsed.Size, p.Modified) ||
			errors.Is(err, os.ErrNotExist) && exists(filepath.Dir(p.Path))
	}
	n := e.without(func(p place) bool { return gone[p] })
	if len(n.Places) < len(e.Places) {
		l.replace(id, e, n)
	}
	if len(n.Places) == 0 {
		return nil
	}
	return n
}

// get gives an entry whose file is still what was shared, and where it is.
func (l *Library) get(id string) (*entry, place) {
	if e := l.fresh(id); e != nil {
		for _, p := range e.Places {
			if exists(p.Path) {
				return e, p
			}
		}
	}
	return nil, place{}
}

// replace puts n in the place of e, unless there is a newer one.
func (l *Library) replace(id string, e, n *entry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.files[id] == e {
		_ = l.put(id, n)
	}
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// ByKey lists the files under a key.
func (l *Library) ByKey(key string) []string {
	l.mu.Lock()
	var ids []string
	for id, e := range l.files {
		if slices.Contains(e.Keys, key) || key == FileKey(id) {
			ids = append(ids, id)
		}
	}
	l.mu.Unlock()
	slices.Sort(ids)
	return slices.DeleteFunc(ids, func(id string) bool {
		e, _ := l.get(id)
		return e == nil
	})
}

// Manifest gives the description as it is sent, nil when the file is not shared.
func (l *Library) Manifest(id string) []byte {
	if e, _ := l.get(id); e != nil {
		return e.Manifest
	}
	return nil
}

// ReadChunk reads piece i of a shared file.
func (l *Library) ReadChunk(id string, i int) ([]byte, error) {
	e, at := l.get(id)
	if e == nil {
		return nil, os.ErrNotExist
	}
	n := e.parsed.Len(i)
	if n == 0 {
		return nil, os.ErrNotExist
	}
	f, err := os.Open(at.Path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data := make([]byte, n)
	if _, err := f.ReadAt(data, int64(i)*Chunk); err != nil {
		return nil, err
	}
	// Whoever gets other bytes than were told takes us for a liar.
	if !e.parsed.Right(i, data) {
		l.wrong(id, at)
		return nil, os.ErrNotExist
	}
	return data, nil
}

// wrong forgets a place whose bytes are not what was told.
func (l *Library) wrong(id string, at place) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if e := l.files[id]; e != nil {
		_ = l.put(id, e.without(func(p place) bool { return p == at }))
	}
}

// Hashes lists the hashes of all keys, for the table.
func (l *Library) Hashes() [][]byte {
	l.mu.Lock()
	defer l.mu.Unlock()
	seen := map[[32]byte]bool{}
	var out [][]byte
	for id, e := range l.files {
		for _, k := range append(slices.Clone(e.Keys), FileKey(id)) {
			if sum := sha256.Sum256([]byte(k)); !seen[sum] {
				seen[sum] = true
				out = append(out, sum[:])
			}
		}
	}
	return out
}

// Version changes with the list.
func (l *Library) Version() uint64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.version
}
