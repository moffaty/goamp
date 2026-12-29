package api_test

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/goamp/sdk/api"
	"github.com/goamp/sdk/sdk"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type exchangeNode struct {
	sdk.Node
	shared  sdk.SharedFile
	keys    []string
	offline bool
	until   time.Time
	end     chan error
}

func (n *exchangeNode) Share(_ context.Context, f sdk.SharedFile) (string, error) {
	n.shared = f
	return "f1", nil
}
func (n *exchangeNode) Keep(paths []string) ([]string, error) { return paths[:1], nil }
func (n *exchangeNode) Unshare(string) error                  { n.shared = sdk.SharedFile{}; return nil }
func (n *exchangeNode) Lookup(ctx context.Context, keys []string) (sdk.Found, error) {
	n.until, _ = ctx.Deadline()
	n.keys = keys
	if n.offline {
		return sdk.Found{}, sdk.ErrOffline
	}
	return sdk.Found{Offers: []sdk.Offer{{File: "f1", Size: 10}}, Unreachable: 2}, nil
}
func (n *exchangeNode) Download(ctx context.Context, _, _ string, progress func(done, total int64)) error {
	progress(4, 10)
	select {
	case err := <-n.end:
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

func TestTransferHandlers(t *testing.T) {
	n := &exchangeNode{end: make(chan error)}
	srv := api.New(n, nil, nil, nil)
	ask := func(method, path, body string) (int, map[string]any) {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		var got map[string]any
		_ = json.Unmarshal(w.Body.Bytes(), &got)
		return w.Code, got
	}

	code, got := ask(http.MethodPost, "/content/share", `{"path":"/a.mp3","title":"T","keys":["k"]}`)
	assert.Equal(t, http.StatusOK, code)
	assert.Equal(t, "f1", got["file"])
	assert.Equal(t, "T", n.shared.Title)
	code, _ = ask(http.MethodPost, "/content/share", `{"path":"a.mp3"}`)
	assert.Equal(t, http.StatusBadRequest, code)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/content/keep", strings.NewReader(`{"paths":["/a.mp3","/b.mp3"]}`)))
	assert.JSONEq(t, `{"held":["/a.mp3"]}`, w.Body.String())
	// An empty question must not take everything back.
	code, _ = ask(http.MethodPost, "/content/keep", `{}`)
	assert.Equal(t, http.StatusBadRequest, code)
	code, _ = ask(http.MethodDelete, "/content/share/f1", "")
	assert.Equal(t, http.StatusNoContent, code)
	assert.Empty(t, n.shared.Path)

	code, got = ask(http.MethodPost, "/content/lookup", `{"keys":["a","b"]}`)
	assert.Equal(t, http.StatusOK, code)
	assert.Len(t, got["offers"], 1)
	assert.EqualValues(t, 2, got["unreachable"])
	assert.Equal(t, []string{"a", "b"}, n.keys)
	assert.Greater(t, time.Until(n.until), time.Minute)
	_, _ = ask(http.MethodPost, "/content/lookup", `{"keys":["a"],"seconds":5}`)
	assert.Less(t, time.Until(n.until), 6*time.Second)
	code, _ = ask(http.MethodPost, "/content/lookup", `{}`)
	assert.Equal(t, http.StatusBadRequest, code)
	n.offline = true
	code, _ = ask(http.MethodPost, "/content/lookup", `{"keys":["a"]}`)
	assert.Equal(t, http.StatusConflict, code)

	state := func(job any) map[string]any {
		_, got := ask(http.MethodGet, "/content/download/"+job.(string), "")
		return got
	}
	begin := func() any {
		code, got := ask(http.MethodPost, "/content/download", `{"file":"f1","path":"/b.mp3"}`)
		require.Equal(t, http.StatusOK, code)
		require.Eventually(t, func() bool { return state(got["job"])["done"] == 4.0 }, time.Second, time.Millisecond)
		return got["job"]
	}
	for _, end := range []error{nil, errors.New("nobody")} {
		job := begin()
		assert.Equal(t, "going", state(job)["state"])
		code, _ = ask(http.MethodPost, "/content/download", `{"file":"f2","path":"/x/../b.mp3"}`)
		assert.Equal(t, http.StatusConflict, code, "one writes a path at a time")
		n.end <- end
		want := "done"
		if end != nil {
			want = "failed"
		}
		require.Eventually(t, func() bool { return state(job)["state"] == want }, time.Second, time.Millisecond)
	}
	job := begin()
	code, _ = ask(http.MethodDelete, "/content/download/"+job.(string), "")
	assert.Equal(t, http.StatusNoContent, code)
	require.Eventually(t, func() bool { return state(job)["state"] == "failed" }, time.Second, time.Millisecond)
	code, _ = ask(http.MethodGet, "/content/download/99", "")
	assert.Equal(t, http.StatusNotFound, code)
	code, _ = ask(http.MethodPost, "/content/download", `{"file":"f1","path":"b.mp3"}`)
	assert.Equal(t, http.StatusBadRequest, code)
}

func TestTheTokenIsAsked(t *testing.T) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	srv := api.New(&exchangeNode{}, nil, nil, nil)
	srv.Token = "secret"
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = l.Close() })
	for _, c := range []struct {
		token string
		want  int
	}{{"", 403}, {"wrong", 403}, {"secret", 200}} {
		r, err := http.NewRequest(http.MethodPost, "http://"+l.Addr().String()+"/content/lookup", strings.NewReader(`{"keys":["k"]}`))
		require.NoError(t, err)
		r.Header.Set(api.TokenHeader, c.token)
		got, err := http.DefaultClient.Do(r)
		require.NoError(t, err)
		_ = got.Body.Close()
		assert.Equal(t, c.want, got.StatusCode, c.token)
	}
}
