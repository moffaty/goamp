// Package api implements the HTTP REST + WebSocket API for the GOAMP node.
package api

import (
	"net"
	"net/http"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/plugin"
)

// Server wires together all HTTP handlers and serves the API.
type Server struct {
	node     sdk.Node
	catalog  sdk.Catalog
	profiles sdk.ProfileAggregator
	plugins  *plugin.Loader
	hub      *WSHub
	jobs     jobs

	// Token is asked from everybody. Empty in a node started by hand.
	Token string
}

// New creates a Server. Call Start to begin accepting connections.
func New(node sdk.Node, cat sdk.Catalog, prof sdk.ProfileAggregator, loader *plugin.Loader) *Server {
	s := &Server{
		node:     node,
		catalog:  cat,
		profiles: prof,
		plugins:  loader,
		hub:      newWSHub(),
	}
	// Wire node events to WebSocket hub so Tauri receives them in real time.
	return s
}

// Serve registers all routes and answers on l. It blocks until the server stops.
func (s *Server) Serve(l net.Listener) error {
	mux := http.NewServeMux()

	// Health + peers
	mux.HandleFunc("GET /health", s.handleHealth)
	mux.HandleFunc("GET /peers", s.handlePeers)

	// Catalog
	mux.HandleFunc("GET /catalog/search", s.handleCatalogSearch)
	mux.HandleFunc("POST /catalog/announce", s.handleCatalogAnnounce)

	// Profiles
	mux.HandleFunc("POST /profiles/sync", s.handleProfileSync)
	mux.HandleFunc("GET /profiles/peers", s.handleGetPeerProfiles)
	mux.HandleFunc("GET /recommendations", s.handleRecommendations)

	// Content (P2P seeding)
	mux.HandleFunc("POST /content/provide", s.handleContentProvide)
	mux.HandleFunc("POST /content/sharing", s.handleContentSharing)
	mux.HandleFunc("POST /network", s.handleNetwork)
	mux.HandleFunc("GET /content", s.handleContentGet)
	s.registerTransferRoutes(mux)

	// WebSocket events
	mux.HandleFunc("GET /events", s.hub.ServeWS)

	// Account (identity & keys)
	s.RegisterAccountRoutes(mux)

	// State sync
	s.RegisterStateSyncRoutes(mux)

	// Session & commands
	s.RegisterSessionRoutes(mux)

	// Plugins
	mux.HandleFunc("GET /plugins", s.handlePluginList)
	// Wildcard for plugin proxy — must be last
	mux.HandleFunc("/plugins/", s.handlePluginProxy)

	var all http.Handler = mux
	if s.Token != "" {
		all = withToken(s.Token, mux)
	}
	return http.Serve(l, LocalOnly(all))
}

// Hub returns the WebSocket hub so the Node can push events.
func (s *Server) Hub() *WSHub {
	return s.hub
}

// Handler returns the Server as an http.Handler. Used in tests.
func (s *Server) Handler() http.Handler { return s }

// ServeHTTP builds the mux and serves a single request. Used in tests.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", s.handleHealth)
	mux.HandleFunc("GET /peers", s.handlePeers)
	mux.HandleFunc("GET /catalog/search", s.handleCatalogSearch)
	mux.HandleFunc("POST /catalog/announce", s.handleCatalogAnnounce)
	mux.HandleFunc("POST /profiles/sync", s.handleProfileSync)
	mux.HandleFunc("GET /profiles/peers", s.handleGetPeerProfiles)
	mux.HandleFunc("GET /recommendations", s.handleRecommendations)
	mux.HandleFunc("POST /content/provide", s.handleContentProvide)
	mux.HandleFunc("POST /content/sharing", s.handleContentSharing)
	mux.HandleFunc("POST /network", s.handleNetwork)
	mux.HandleFunc("GET /content", s.handleContentGet)
	s.registerTransferRoutes(mux)
	mux.HandleFunc("GET /events", s.hub.ServeWS)
	mux.HandleFunc("GET /plugins", s.handlePluginList)
	mux.HandleFunc("/plugins/", s.handlePluginProxy)
	mux.ServeHTTP(w, r)
}
