package content_test

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/goamp/sdk/sdk/content"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var about = content.Manifest{Artist: "A", Title: "T", Duration: 3, Format: "mp3"}

func write(t *testing.T, size int) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "track.mp3")
	require.NoError(t, os.WriteFile(path, bytes.Repeat([]byte("sound"), size/5+1)[:size], 0o600))
	return path
}

func TestAFileIsSharedInPieces(t *testing.T) {
	path := write(t, content.Chunk+10)
	l := content.Open(t.TempDir())
	id, err := l.Add(context.Background(), path, about, []string{"youtube:x", "name:v1:y"})
	require.NoError(t, err)
	for _, k := range []string{"youtube:x", "name:v1:y", content.FileKey(id)} {
		assert.Equal(t, []string{id}, l.ByKey(k), k)
	}
	assert.Empty(t, l.ByKey("youtube:z"))
	assert.Len(t, l.Hashes(), 3)

	m, err := content.Parse(l.Manifest(id), id)
	require.NoError(t, err)
	assert.Equal(t, int64(content.Chunk+10), m.Size)
	whole, err := os.ReadFile(path)
	require.NoError(t, err)
	var got []byte
	for i := range m.Hashes {
		data, err := l.ReadChunk(id, i)
		require.NoError(t, err)
		assert.True(t, m.Right(i, data))
		assert.False(t, m.Right(i, append([]byte{1}, data[1:]...)))
		got = append(got, data...)
	}
	assert.Equal(t, whole, got)
	for _, i := range []int{-1, 2} {
		_, err := l.ReadChunk(id, i)
		assert.Error(t, err)
	}
}

func TestTheListSurvivesARestart(t *testing.T) {
	dir, path := t.TempDir(), write(t, 100)
	id, err := content.Open(dir).Add(context.Background(), path, about, []string{"youtube:x"})
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(dir, strings.Repeat("0", 64)+".json"), []byte("{"), 0o600))
	l := content.Open(dir)
	assert.Equal(t, []string{id}, l.ByKey("youtube:x"))
	require.NoError(t, l.Remove(id))
	assert.Empty(t, content.Open(dir).ByKey("youtube:x"))
	assert.FileExists(t, path)
}

func TestAChangedFileIsNoLongerShared(t *testing.T) {
	path := write(t, 100)
	l := content.Open(t.TempDir())
	id, err := l.Add(context.Background(), path, about, []string{"youtube:x"})
	require.NoError(t, err)
	v := l.Version()
	require.NoError(t, os.Chtimes(path, time.Now(), time.Now().Add(time.Hour)))
	assert.Empty(t, l.ByKey("youtube:x"))
	_, err = l.ReadChunk(id, 0)
	assert.Error(t, err)
	assert.NotEqual(t, v, l.Version())

	// Shared again as it is now, once.
	_, err = l.Add(context.Background(), path, about, []string{"youtube:x"})
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, []byte("another"), 0o600))
	again, err := l.Add(context.Background(), path, about, []string{"youtube:x"})
	require.NoError(t, err)
	assert.Equal(t, []string{again}, l.ByKey("youtube:x"))
}

func TestNotEverythingIsShared(t *testing.T) {
	l := content.Open(t.TempDir())
	big := filepath.Join(t.TempDir(), "big.mp3")
	require.NoError(t, os.WriteFile(big, nil, 0o600))
	for name, add := range map[string]func() error{
		"empty":   func() error { _, err := l.Add(context.Background(), big, about, nil); return err },
		"folder":  func() error { _, err := l.Add(context.Background(), t.TempDir(), about, nil); return err },
		"missing": func() error { _, err := l.Add(context.Background(), big+"x", about, nil); return err },
		"format": func() error {
			m := about
			m.Format = "exe"
			_, err := l.Add(context.Background(), write(t, 10), m, nil)
			return err
		},
		"large": func() error {
			require.NoError(t, os.Truncate(big, content.MaxFile+1))
			_, err := l.Add(context.Background(), big, about, nil)
			return err
		},
	} {
		assert.Error(t, add(), name)
	}
	assert.Empty(t, l.Hashes())
}

func TestALyingDescriptionIsRefused(t *testing.T) {
	l := content.Open(t.TempDir())
	id, err := l.Add(context.Background(), write(t, content.Chunk+10), about, nil)
	require.NoError(t, err)
	raw := l.Manifest(id)
	_, err = content.Parse(raw, strings.Repeat("0", 64))
	assert.Error(t, err, "another file")
	for name, spoil := range map[string]func(*content.Manifest){
		"version":  func(m *content.Manifest) { m.V = 2 },
		"size":     func(m *content.Manifest) { m.Size += content.Chunk },
		"no size":  func(m *content.Manifest) { m.Size, m.Hashes = 0, nil },
		"huge":     func(m *content.Manifest) { m.Size = 1 << 40 },
		"negative": func(m *content.Manifest) { m.Size = -5 },
		"pieces":   func(m *content.Manifest) { m.Chunk = 1 },
		"hashes":   func(m *content.Manifest) { m.Hashes = m.Hashes[:1] },
		"hash":     func(m *content.Manifest) { m.Hashes[0] = []byte("short") },
		"format":   func(m *content.Manifest) { m.Format = "../../x" },
		"duration": func(m *content.Manifest) { m.Duration = -1 },
		"title":    func(m *content.Manifest) { m.Title = strings.Repeat("x", 501) },
	} {
		var m content.Manifest
		require.NoError(t, json.Unmarshal(raw, &m))
		spoil(&m)
		_, err := content.Parse(m.Bytes(), m.ID())
		assert.Error(t, err, name)
	}
}

// The size and the time are the same, the sound is not.
func TestOtherBytesAreNotGiven(t *testing.T) {
	path := write(t, 100)
	l := content.Open(t.TempDir())
	id, err := l.Add(context.Background(), path, about, []string{"youtube:x"})
	require.NoError(t, err)
	i, err := os.Stat(path)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(path, make([]byte, 100), 0o600))
	require.NoError(t, os.Chtimes(path, i.ModTime(), i.ModTime()))
	_, err = l.ReadChunk(id, 0)
	assert.ErrorIs(t, err, os.ErrNotExist)
	assert.Empty(t, l.ByKey("youtube:x"))
}

func TestAnEntryThatCannotBeDeletedIsForgotten(t *testing.T) {
	dir := t.TempDir()
	l := content.Open(dir)
	id, err := l.Add(context.Background(), write(t, 100), about, []string{"youtube:x"})
	require.NoError(t, err)
	require.NoError(t, os.Chmod(dir, 0o500))
	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })
	require.NoError(t, l.Remove(id))
	assert.Empty(t, content.Open(dir).ByKey("youtube:x"))
	assert.Error(t, l.Remove("../../a"))
}

func TestKeepTakesBackWhatIsNotWanted(t *testing.T) {
	dir, state := t.TempDir(), t.TempDir()
	put := func(name, text string) string {
		p := filepath.Join(dir, name)
		require.NoError(t, os.WriteFile(p, []byte(text), 0o600))
		return p
	}
	a, b, twin := put("a", "one"), put("b", "two"), put("twin", "one")
	m := content.Manifest{Artist: "A", Title: "T", Duration: 1, Format: "mp3"}
	l := content.Open(state)
	for _, p := range []string{a, b, twin} {
		_, err := l.Add(context.Background(), p, m, []string{"k:" + filepath.Base(p)})
		require.NoError(t, err)
	}
	held, err := l.Keep([]string{a, b, twin})
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{a, b, twin}, held, "copies do not push each other out")

	// One copy goes, the other is still given.
	require.NoError(t, os.Remove(a))
	require.Len(t, l.ByKey("k:a"), 1)
	// A changed file is not held any more, so that it is given anew.
	put("b", "other")
	held, err = l.Keep([]string{a, b, twin})
	require.NoError(t, err)
	assert.Equal(t, []string{twin}, held)

	held, err = l.Keep([]string{})
	require.NoError(t, err)
	assert.Empty(t, held)
	assert.Empty(t, l.ByKey("k:twin"))
	assert.Empty(t, content.Open(state).ByKey("k:twin"), "also after a restart")
	// What was being added meanwhile does not come back.
	_, err = l.Add(context.Background(), twin, m, nil)
	require.Error(t, err)
	ended, end := context.WithCancel(context.Background())
	end()
	_, err = content.Open(state).Add(ended, twin, m, nil)
	require.ErrorIs(t, err, context.Canceled)
}
