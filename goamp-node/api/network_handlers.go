package api

import (
	"encoding/json"
	"net/http"

	"github.com/goamp/sdk/sdk"
)

// handleNetwork chooses where the node meets peers:
// {"lan":true,"internet":false}. The node is silent until this is called, and
// not in the internet unless that is said.
func (s *Server) handleNetwork(w http.ResponseWriter, r *http.Request) {
	var body struct {
		LAN      *bool `json:"lan"`
		Internet bool  `json:"internet"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.LAN == nil {
		http.Error(w, "lan required", http.StatusBadRequest)
		return
	}
	n, ok := s.node.(sdk.Networked)
	if !ok {
		http.Error(w, "this node has no network", http.StatusNotImplemented)
		return
	}
	if err := n.SetNetwork(sdk.Network{LAN: *body.LAN, Internet: body.Internet}); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
