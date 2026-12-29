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
	now    sdk.Network
	shared sdk.Network
	upload int
	fail   error
}

var _ sdk.Networked = (*networkNode)(nil)

func (n *networkNode) SetSharing(on bool)         { n.shared.LAN = on }
func (n *networkNode) SetInternetSharing(on bool) { n.shared.Internet = on }

func (n *networkNode) SetUploadSpeed(speed int) { n.upload = speed }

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

	assert.Equal(t, http.StatusNoContent, post(`{"lan":true,"internet":true}`))
	assert.Equal(t, sdk.Network{LAN: true, Internet: true}, n.now)
	assert.Equal(t, http.StatusNoContent, post(`{"lan":true}`))
	assert.False(t, n.now.Internet, "never without being told")

	n.fail = errors.New("no port")
	assert.Equal(t, http.StatusInternalServerError, post(`{"lan":true}`))
}

// The consent that was given for the local network says nothing of others.
func TestSharingHandlerKeepsTheInternetApart(t *testing.T) {
	n := &networkNode{}
	srv := api.New(n, nil, nil, nil)
	for _, c := range []struct {
		body string
		want sdk.Network
	}{
		{`{"enabled":true}`, sdk.Network{LAN: true}},
		{`{"enabled":true,"internet":true}`, sdk.Network{LAN: true, Internet: true}},
		{`{"enabled":false,"internet":true}`, sdk.Network{}},
	} {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/content/sharing", strings.NewReader(c.body)))
		assert.Equal(t, http.StatusNoContent, w.Code)
		assert.Equal(t, c.want, n.shared, c.body)
	}
}

func TestSharingHandlerTakesTheSpeed(t *testing.T) {
	n := &networkNode{upload: 7}
	srv := api.New(n, nil, nil, nil)
	post := func(body string) int {
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/content/sharing", strings.NewReader(body)))
		return w.Code
	}
	assert.Equal(t, http.StatusNoContent, post(`{"enabled":true}`))
	assert.Equal(t, 7, n.upload, "not told, not changed")
	assert.Equal(t, http.StatusNoContent, post(`{"enabled":true,"upload":0}`))
	assert.Zero(t, n.upload)
	assert.Equal(t, http.StatusBadRequest, post(`{"enabled":false,"upload":-1}`))
	assert.True(t, n.shared.LAN, "a bad request changes nothing")
}
