package content

import (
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

	"github.com/goamp/sdk/sdk"
)

// Library is the list of shared files. They stay where they are: a file that
// changed or went away is no longer shared.
type Library struct {
	dir string

	mu      sync.Mutex
	files   map[string]*entry
	version uint64
}

type entry struct {
	Path     string          `json:"path"`
	Modified time.Time       `json:"modified"`
	Keys     []string        `json:"keys"`
	Manifest json.RawMessage `json:"manifest"`

	parsed *Manifest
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
		if e.parsed, err = Parse(e.Manifest, id); err == nil {
			l.files[id] = &e
		}
	}
	return l
}

// Add shares the file at path under keys. m tells artist, title, duration and
// format, the rest is taken from the file.
func (l *Library) Add(path string, m Manifest, keys []string) (string, error) {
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
	for other, e := range l.files {
		if e.Path == path && other != id {
			_ = l.drop(other)
		}
	}
	e := &entry{Path: path, Modified: before.ModTime(), Manifest: raw, parsed: &m}
	if old := l.files[id]; old != nil {
		e.Keys = old.Keys
	}
	for _, k := range keys {
		if k != "" && len(k) <= 4<<10 && !slices.Contains(e.Keys, k) {
			e.Keys = append(slices.Clone(e.Keys), k)
		}
	}
	b, err := json.Marshal(e)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(l.dir, 0o700); err != nil {
		return "", err
	}
	name := l.name(id)
	if err := os.WriteFile(name+".new", b, 0o600); err != nil {
		return "", err
	}
	if err := os.Rename(name+".new", name); err != nil {
		return "", err
	}
	l.files[id] = e
	l.version++
	return id, nil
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

// get gives an entry whose file is still what was shared.
func (l *Library) get(id string) *entry {
	l.mu.Lock()
	e := l.files[id]
	l.mu.Unlock()
	if e == nil {
		return nil
	}
	// Not under the lock: a disk that does not answer must not stop the others.
	i, err := os.Stat(e.Path)
	if err == nil && same(i, e.parsed.Size, e.Modified) {
		return e
	}
	if err == nil || errors.Is(err, os.ErrNotExist) && exists(filepath.Dir(e.Path)) {
		l.forget(id, e)
	}
	// Else the disk is away and may come back.
	return nil
}

// forget drops an entry that is no longer true, unless there is a newer one.
func (l *Library) forget(id string, e *entry) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.files[id] == e {
		_ = l.drop(id)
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
	return slices.DeleteFunc(ids, func(id string) bool { return l.get(id) == nil })
}

// Manifest gives the description as it is sent, nil when the file is not shared.
func (l *Library) Manifest(id string) []byte {
	if e := l.get(id); e != nil {
		return e.Manifest
	}
	return nil
}

// ReadChunk reads piece i of a shared file.
func (l *Library) ReadChunk(id string, i int) ([]byte, error) {
	e := l.get(id)
	if e == nil {
		return nil, os.ErrNotExist
	}
	n := e.parsed.Len(i)
	if n == 0 {
		return nil, os.ErrNotExist
	}
	f, err := os.Open(e.Path)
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
		l.forget(id, e)
		return nil, os.ErrNotExist
	}
	return data, nil
}

// List tells the files and where they are.
func (l *Library) List() []sdk.Shared {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]sdk.Shared, 0, len(l.files))
	for id, e := range l.files {
		out = append(out, sdk.Shared{File: id, Path: e.Path})
	}
	return out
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
