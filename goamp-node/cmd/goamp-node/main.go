// goamp-node is the GOAMP P2P node binary.
// It is a thin wrapper around the github.com/goamp/sdk library.
// Tauri spawns it as a sidecar and communicates via HTTP REST + WebSocket.
package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"

	"github.com/goamp/sdk/api"
	"github.com/goamp/sdk/config"
	"github.com/goamp/sdk/identity"
	goampsdk "github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/archive"
	"github.com/goamp/sdk/sdk/catalog"
	"github.com/goamp/sdk/sdk/content"
	"github.com/goamp/sdk/sdk/node"
	"github.com/goamp/sdk/sdk/plugin"
	"github.com/goamp/sdk/sdk/profiles"
	"github.com/goamp/sdk/store"
)

func main() {
	var (
		mode       = flag.String("mode", "", "node mode: client|full|server (overrides config)")
		apiPort    = flag.Int("api-port", 0, "HTTP API port (overrides config)")
		configPath = flag.String("config", "", "path to node.toml (default: ~/.goamp/node.toml)")
		dataDir    = flag.String("data-dir", "", "data directory (overrides config; host passes the OS app-data folder)")
	)
	withParent := flag.Bool("with-parent", false, "stop when stdin closes: the app that started the node is gone")
	flag.Parse()
	// Not an argument: those are seen by every program.
	token := os.Getenv("GOAMP_NODE_TOKEN")
	_ = os.Unsetenv("GOAMP_NODE_TOKEN")

	// 1. Load config — default location follows OS conventions (see config.DefaultDataDir).
	cfgPath := *configPath
	if cfgPath == "" {
		cfgPath = filepath.Join(config.DefaultDataDir(), "node.toml")
	}
	cfg, err := config.Load(cfgPath)
	if err != nil {
		log.Fatalf("config: %v", err)
	}
	if *mode != "" {
		cfg.Node.Mode = *mode
	}
	if *apiPort != 0 {
		cfg.Node.APIPort = *apiPort
	}
	// --data-dir unifies node storage with the Tauri app's app-data folder.
	// Applied last so it wins over both the config file and defaults.
	if *dataDir != "" {
		config.ApplyDataDir(cfg, *dataDir)
	}

	// 2. Ensure data directory exists
	if err := os.MkdirAll(cfg.Node.DataDir, 0700); err != nil {
		log.Fatalf("data dir: %v", err)
	}

	// 3. Load or generate persistent identity key
	privKey, err := identity.LoadOrGenerate(cfg.Identity.KeyPath)
	if err != nil {
		log.Fatalf("identity: %v", err)
	}

	// 4. Open SQLite store
	db, err := store.Open(cfg.Node.DataDir)
	if err != nil {
		log.Fatalf("store: %v", err)
	}
	defer db.Close()

	// 5. Build catalog + profiles
	cat := catalog.New(db, "local")
	arch := archive.New(cfg.Archive.StoragePath, cfg.Archive.QuotaGB)
	prof := profiles.New(db)

	// 6. Load plugins
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	loader := plugin.NewLoader(cfg.Plugins.Dir)
	if cfg.Plugins.Enabled {
		loader.LoadAll(ctx)
	}
	defer loader.Close()

	// 7. Build P2P node (real libp2p, Plan 2)
	var srv *api.Server
	n, err := node.NewSwitch(node.Config{
		PrivKey:    privKey,
		ListenAddr: "/ip4/0.0.0.0/tcp/0",
		PeersFile:  filepath.Join(cfg.Node.DataDir, "internet-peers.json"),
		PortFile:   filepath.Join(cfg.Node.DataDir, "internet-port"),
		Catalog:    cat,
		Archive:    arch,
		Library:    content.Open(filepath.Join(cfg.Node.DataDir, "shared")),
		Profiles:   prof,
		EmitFn: func(e goampsdk.Event) {
			if srv != nil {
				srv.Hub().Broadcast(e)
			}
		},
	})
	if err != nil {
		log.Fatalf("node: %v", err)
	}

	// Silent and serving nothing until the app says what the user chose:
	// POST /network and /content/sharing.
	// 8. Build HTTP server
	srv = api.New(n, cat, prof, loader)
	srv.Token = token

	defer n.Stop()

	// Signal handling — graceful shutdown on SIGTERM or SIGINT
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGTERM, syscall.SIGINT)
	if *withParent {
		go func() {
			// Closes however the app ends, a crash too. Without this the node
			// would go on sharing where no switch reaches it.
			_, _ = io.Copy(io.Discard, os.Stdin)
			sigCh <- syscall.SIGTERM
		}()
	}
	go func() {
		<-sigCh
		log.Println("[goamp-node] shutting down…")
		n.Stop()
		cancel()
		db.Close()
		os.Exit(0)
	}()

	// This computer only: the API reads files and changes what is shared, so
	// nobody else on the network may reach it.
	l, err := listen(cfg.Node.APIPort)
	if err != nil {
		log.Fatalf("listen: %v", err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	log.Printf("[goamp-node] mode=%s peer=%s api=%s", cfg.Node.Mode, n.ID(), l.Addr())

	// The port is open from here on: tell Tauri where to find it.
	fmt.Printf("ready:%d\n", port)
	os.Stdout.Sync()

	if err := srv.Serve(l); err != nil {
		log.Fatalf("server: %v", err)
	}
}

// listen opens the API port, or any free one when another program holds it.
func listen(port int) (net.Listener, error) {
	l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		log.Printf("[goamp-node] port %d: %v, taking a free one", port, err)
		return net.Listen("tcp", "127.0.0.1:0")
	}
	return l, nil
}
