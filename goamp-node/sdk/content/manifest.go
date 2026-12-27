// Package content describes shared files and keeps the list of them.
package content

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"unicode/utf8"
)

const (
	// Chunk is how much is sent, checked and told to be there at once.
	Chunk = 256 << 10
	// MaxFile is far above any single track.
	MaxFile = 256 << 20
	// MaxManifest is above the description of the largest file.
	MaxManifest = 1 << 20

	maxText = 500
)

// Formats are those the player plays.
var Formats = []string{"aac", "flac", "m4a", "mp3", "ogg", "opus", "wav", "webm"}

// Manifest describes a file. The hash of its bytes is the number of the file,
// so whoever asks for a number can check the description, and with it every
// piece at once.
type Manifest struct {
	V        int      `json:"v"`
	Artist   string   `json:"artist"`
	Title    string   `json:"title"`
	Duration float64  `json:"duration"`
	Format   string   `json:"format"`
	Size     int64    `json:"size"`
	Chunk    int      `json:"chunk"`
	Hashes   [][]byte `json:"hashes"`
}

// Bytes is what the number is made of. Others keep what they were sent and do
// not make it anew.
func (m *Manifest) Bytes() []byte {
	b, _ := json.Marshal(m)
	return b
}

// ID is the number of a file with this description.
func ID(manifest []byte) string {
	sum := sha256.Sum256(manifest)
	return hex.EncodeToString(sum[:])
}

func (m *Manifest) ID() string { return ID(m.Bytes()) }

// Parse reads a description somebody sent for the file id.
func Parse(b []byte, id string) (*Manifest, error) {
	if len(b) > MaxManifest {
		return nil, errors.New("the description is too large")
	}
	if ID(b) != id {
		return nil, errors.New("the description is of another file")
	}
	var m Manifest
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, fmt.Errorf("description: %w", err)
	}
	return &m, m.check()
}

func (m *Manifest) check() error {
	switch {
	case m.V != 1:
		return fmt.Errorf("unknown description version %d", m.V)
	case m.Size < 1 || m.Size > MaxFile:
		return fmt.Errorf("a file of %d bytes", m.Size)
	case m.Chunk != Chunk:
		return fmt.Errorf("pieces of %d bytes", m.Chunk)
	case int64(len(m.Hashes)) != (m.Size+Chunk-1)/Chunk:
		return fmt.Errorf("%d pieces for %d bytes", len(m.Hashes), m.Size)
	case slices.ContainsFunc(m.Hashes, func(h []byte) bool { return len(h) != sha256.Size }):
		return errors.New("a hash of a wrong length")
	case !slices.Contains(Formats, m.Format):
		return fmt.Errorf("unknown format %.20q", m.Format)
	case math.IsNaN(m.Duration) || m.Duration < 0 || m.Duration > 24*60*60:
		return fmt.Errorf("a duration of %f s", m.Duration)
	case !fits(m.Artist) || !fits(m.Title):
		return errors.New("a name is too long")
	}
	return nil
}

func fits(s string) bool { return len(s) <= 4*maxText && utf8.RuneCountInString(s) <= maxText }

// Len is the size of piece i, 0 when there is none.
func (m *Manifest) Len(i int) int {
	if i < 0 || i >= len(m.Hashes) {
		return 0
	}
	return int(min(Chunk, m.Size-int64(i)*Chunk))
}

// Right tells whether data is piece i.
func (m *Manifest) Right(i int, data []byte) bool {
	if len(data) == 0 || len(data) != m.Len(i) {
		return false
	}
	sum := sha256.Sum256(data)
	return bytes.Equal(sum[:], m.Hashes[i])
}
