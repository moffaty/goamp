package api_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/goamp/sdk/api"
	"github.com/stretchr/testify/assert"
)

func TestLocalOnly(t *testing.T) {
	h := api.LocalOnly(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	for _, c := range []struct {
		host, origin string
		want         int
	}{
		{"127.0.0.1:7472", "", http.StatusNoContent},
		{"localhost:7472", "", http.StatusNoContent},
		{"[::1]:7472", "", http.StatusNoContent},
		{"192.168.1.5:7472", "", http.StatusForbidden},
		{"evil.example:7472", "", http.StatusForbidden},
		{"127.0.0.1:7472", "https://evil.example", http.StatusForbidden},
	} {
		r := httptest.NewRequest(http.MethodPost, "/content/provide", nil)
		r.Host = c.host
		if c.origin != "" {
			r.Header.Set("Origin", c.origin)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		assert.Equal(t, c.want, w.Code, "%s %s", c.host, c.origin)
	}
}
