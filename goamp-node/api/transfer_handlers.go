package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/goamp/sdk/sdk"
)

const (
	lookupTime = 75 * time.Second
	maxLookup  = 10
	// jobKept is how long the end of a download can be asked for.
	jobKept = 10 * time.Minute
)

// job is a download that goes on after the request that began it.
type job struct {
	State string `json:"state"` // going, done, failed
	Done  int64  `json:"done"`
	Total int64  `json:"total"`
	Error string `json:"error,omitempty"`

	path   string
	cancel context.CancelFunc
}

type jobs struct {
	mu   sync.Mutex
	last int
	all  map[string]*job
}

func (s *Server) exchange(w http.ResponseWriter) (sdk.Exchange, bool) {
	x, ok := s.node.(sdk.Exchange)
	if !ok {
		http.Error(w, "this node passes no files", http.StatusNotImplemented)
	}
	return x, ok
}

func reply(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

// handleShare offers a file of this computer: sdk.SharedFile, answers {"file"}.
func (s *Server) handleShare(w http.ResponseWriter, r *http.Request) {
	var f sdk.SharedFile
	if err := json.NewDecoder(r.Body).Decode(&f); err != nil || !filepath.IsAbs(f.Path) {
		http.Error(w, "an absolute path is required", http.StatusBadRequest)
		return
	}
	x, ok := s.exchange(w)
	if !ok {
		return
	}
	id, err := x.Share(r.Context(), f)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	reply(w, map[string]string{"file": id})
}

func (s *Server) handleUnshare(w http.ResponseWriter, r *http.Request) {
	if x, ok := s.exchange(w); ok {
		if err := x.Unshare(r.PathValue("file")); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

// handleKeep takes back every file that is not in {"paths":[…]} and answers
// {"held":[…]}, the paths that are offered already.
func (s *Server) handleKeep(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Paths *[]string `json:"paths"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Paths == nil {
		http.Error(w, "paths required", http.StatusBadRequest)
		return
	}
	if x, ok := s.exchange(w); ok {
		held, err := x.Keep(*body.Paths)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		reply(w, map[string][]string{"held": held})
	}
}

// handleLookup asks peers for {"keys":[…]} and answers sdk.Found. With
// "seconds" it answers by then with what came.
func (s *Server) handleLookup(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Keys    []string `json:"keys"`
		Seconds int      `json:"seconds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.Keys) == 0 || len(body.Keys) > maxLookup {
		http.Error(w, "keys required", http.StatusBadRequest)
		return
	}
	x, ok := s.exchange(w)
	if !ok {
		return
	}
	limit := lookupTime
	if body.Seconds > 0 {
		limit = min(limit, time.Duration(body.Seconds)*time.Second)
	}
	ctx, cancel := context.WithTimeout(r.Context(), limit)
	defer cancel()
	found, err := x.Lookup(ctx, body.Keys)
	if errors.Is(err, sdk.ErrOffline) {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	reply(w, found)
}

// handleDownload begins to get {"file","path"} and answers {"job"} at once.
func (s *Server) handleDownload(w http.ResponseWriter, r *http.Request) {
	var body struct {
		File string `json:"file"`
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.File == "" || !filepath.IsAbs(body.Path) {
		http.Error(w, "file and an absolute path required", http.StatusBadRequest)
		return
	}
	x, ok := s.exchange(w)
	if !ok {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	j := &job{State: "going", path: filepath.Clean(body.Path), cancel: cancel}
	s.jobs.mu.Lock()
	for _, other := range s.jobs.all {
		if other.State == "going" && other.path == j.path {
			s.jobs.mu.Unlock()
			cancel()
			http.Error(w, "this path is being written", http.StatusConflict)
			return
		}
	}
	if s.jobs.all == nil {
		s.jobs.all = map[string]*job{}
	}
	s.jobs.last++
	id := strconv.Itoa(s.jobs.last)
	s.jobs.all[id] = j
	s.jobs.mu.Unlock()

	go func() {
		defer cancel()
		err := x.Download(ctx, body.File, j.path, func(done, total int64) {
			s.jobs.mu.Lock()
			defer s.jobs.mu.Unlock()
			j.Done, j.Total = done, total
		})
		s.jobs.mu.Lock()
		if j.State = "done"; err != nil {
			j.State, j.Error = "failed", err.Error()
		}
		s.jobs.mu.Unlock()
		time.AfterFunc(jobKept, func() {
			s.jobs.mu.Lock()
			defer s.jobs.mu.Unlock()
			delete(s.jobs.all, id)
		})
	}()
	reply(w, map[string]string{"job": id})
}

func (s *Server) handleDownloadState(w http.ResponseWriter, r *http.Request) {
	s.jobs.mu.Lock()
	j, ok := s.jobs.all[r.PathValue("job")]
	var now job
	if ok {
		now = *j
	}
	s.jobs.mu.Unlock()
	if !ok {
		http.Error(w, "no such download", http.StatusNotFound)
		return
	}
	reply(w, now)
}

// handleDownloadStop leaves what was got for the next time.
func (s *Server) handleDownloadStop(w http.ResponseWriter, r *http.Request) {
	s.jobs.mu.Lock()
	j, ok := s.jobs.all[r.PathValue("job")]
	s.jobs.mu.Unlock()
	if !ok {
		http.Error(w, "no such download", http.StatusNotFound)
		return
	}
	j.cancel()
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) registerTransferRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /content/share", s.handleShare)
	mux.HandleFunc("POST /content/keep", s.handleKeep)
	mux.HandleFunc("DELETE /content/share/{file}", s.handleUnshare)
	mux.HandleFunc("POST /content/lookup", s.handleLookup)
	mux.HandleFunc("POST /content/download", s.handleDownload)
	mux.HandleFunc("GET /content/download/{job}", s.handleDownloadState)
	mux.HandleFunc("DELETE /content/download/{job}", s.handleDownloadStop)
}
