package api_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/goamp/sdk/api"
	"github.com/goamp/sdk/sdk/catalog"
	"github.com/goamp/sdk/sdk/node"
	"github.com/goamp/sdk/sdk/plugin"
	"github.com/goamp/sdk/sdk/profiles"
	"github.com/goamp/sdk/store"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newTestServer(t *testing.T) *api.Server {
	t.Helper()
	st, err := store.Open(":memory:")
	require.NoError(t, err)
	t.Cleanup(func() { st.Close() })

	n := node.NewStub(nil)
	cat := catalog.New(st, "local")
	prof := profiles.New(st)
	loader := plugin.NewLoader(t.TempDir())

	return api.New(n, cat, prof, loader)
}

func TestHealthEndpoint(t *testing.T) {
	srv := newTestServer(t)

	req := httptest.NewRequest(http.MethodGet, "/health", nil)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)

	var body map[string]any
	require.NoError(t, json.NewDecoder(w.Body).Decode(&body))
	assert.Equal(t, "ok", body["status"])
	assert.Contains(t, body, "peer_count")
	assert.Contains(t, body, "uptime_secs")
	assert.Contains(t, body, "version")
}

func TestCatalogSearchEmpty(t *testing.T) {
	srv := newTestServer(t)

	req := httptest.NewRequest(http.MethodGet, "/catalog/search?q=test", nil)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)

	var body map[string]any
	require.NoError(t, json.NewDecoder(w.Body).Decode(&body))
	assert.Contains(t, body, "tracks")
}

func TestCatalogAnnounce(t *testing.T) {
	srv := newTestServer(t)

	body := `{"track_id":"abc123"}`
	req := httptest.NewRequest(http.MethodPost, "/catalog/announce", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)

	assert.Equal(t, http.StatusNoContent, w.Code)
}

func TestCatalogAnnounceMissingTrackID(t *testing.T) {
	srv := newTestServer(t)

	req := httptest.NewRequest(http.MethodPost, "/catalog/announce", strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)

	assert.Equal(t, http.StatusBadRequest, w.Code)
}

func TestRecommendationsEmpty(t *testing.T) {
	srv := newTestServer(t)

	req := httptest.NewRequest(http.MethodGet, "/recommendations", nil)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)

	var body map[string]any
	require.NoError(t, json.NewDecoder(w.Body).Decode(&body))
	assert.Contains(t, body, "recommendations")
}

func TestProfileSyncReturns204(t *testing.T) {
	srv := newTestServer(t)
	body := `{"version":1,"liked_hashes":["h1","h2"],"total_listens":5}`
	req := httptest.NewRequest(http.MethodPost, "/profiles/sync", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)
	assert.Equal(t, http.StatusNoContent, w.Code)
}

func TestGetPeerProfilesEmpty(t *testing.T) {
	srv := newTestServer(t)
	req := httptest.NewRequest(http.MethodGet, "/profiles/peers", nil)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)
	assert.Equal(t, http.StatusOK, w.Code)
	var body map[string]any
	require.NoError(t, json.NewDecoder(w.Body).Decode(&body))
	assert.Contains(t, body, "profiles")
}

// The user's own profile is sent out, not listed as another person's: it would
// count their listens twice in the community charts.
func TestOwnProfileIsNotAPeer(t *testing.T) {
	srv := newTestServer(t)

	// The exact shape the app sends.
	p := `{"version":1,"liked_hashes":["hash1"],"listen_pairs":[["a","b"]],"genre_weights":{},"total_listens":3,
		"generated_at":1766600000,"top_tracks":[{"canonical_id":"a","artist":"Band","title":"Song","play_count":2}]}`
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/profiles/sync", strings.NewReader(p)))
	require.Equal(t, http.StatusNoContent, w.Code, w.Body.String())

	w2 := httptest.NewRecorder()
	srv.ServeHTTP(w2, httptest.NewRequest(http.MethodGet, "/profiles/peers?limit=10", nil))
	var body map[string]any
	require.NoError(t, json.NewDecoder(w2.Body).Decode(&body))
	assert.Empty(t, body["profiles"])
}

func TestContentSharingNeedsAValue(t *testing.T) {
	srv := newTestServer(t)
	for body, want := range map[string]int{`{"enabled":false}`: http.StatusNoContent, `{}`: http.StatusBadRequest} {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/content/sharing", strings.NewReader(body)))
		assert.Equal(t, want, w.Code, body)
	}
}

func TestPeersEndpoint(t *testing.T) {
	srv := newTestServer(t)

	req := httptest.NewRequest(http.MethodGet, "/peers", nil)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, req)

	assert.Equal(t, http.StatusOK, w.Code)

	var body map[string]any
	require.NoError(t, json.NewDecoder(w.Body).Decode(&body))
	assert.Contains(t, body, "peers")
}
