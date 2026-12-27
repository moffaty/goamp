package api_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/goamp/sdk/api"
	"github.com/goamp/sdk/sdk"
	"github.com/stretchr/testify/assert"
)

type networkNode struct {
	sdk.Node
	now  sdk.Network
	fail error
}

func (n *networkNode) Network() sdk.Network { return n.now }
func (n *networkNode) SetNetwork(want sdk.Network) error {
	if n.fail == nil {
		n.now = want
	}
	return n.fail
}

func TestNetworkHandler(t *testing.T) {
	n := &networkNode{}
	srv := api.New(n, nil, nil, nil)
	post := func(body string) int {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/network", strings.NewReader(body)))
		return w.Code
	}

	assert.Equal(t, http.StatusNoContent, post(`{"lan":true}`))
	assert.True(t, n.now.LAN)
	assert.Equal(t, http.StatusBadRequest, post(`{}`))
	assert.Equal(t, http.StatusBadRequest, post(`nonsense`))
	assert.True(t, n.now.LAN, "a bad request changes nothing")
	assert.Equal(t, http.StatusNoContent, post(`{"lan":false}`))
	assert.False(t, n.now.LAN)

	n.fail = errors.New("no port")
	assert.Equal(t, http.StatusInternalServerError, post(`{"lan":true}`))
}
