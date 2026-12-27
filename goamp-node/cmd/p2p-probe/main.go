// p2p-probe answers one question: can two computers in different networks find
// each other and pass a track without a server of ours? Run it with the same
// --code on both. It is the internet half of the node itself, meets through the
// public IPFS network and prints no addresses.
package main

import (
	"context"
	"crypto/rand"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/goamp/sdk/sdk"
	"github.com/goamp/sdk/sdk/content"
	"github.com/goamp/sdk/sdk/node"
	"github.com/libp2p/go-libp2p/core/crypto"
	ma "github.com/multiformats/go-multiaddr"
)

const size = 5 << 20

var began = time.Now()

func say(f string, a ...any) {
	fmt.Printf("%6.1fs  %s\n", time.Since(began).Seconds(), fmt.Sprintf(f, a...))
}

// ways describes the addresses without giving them away.
func ways(as []ma.Multiaddr) string {
	direct, relay := 0, 0
	for _, a := range as {
		if _, err := a.ValueForProtocol(ma.P_CIRCUIT); err == nil {
			relay++
		} else {
			direct++
		}
	}
	return fmt.Sprintf("%d direct, %d through relays", direct, relay)
}

func main() {
	code := flag.String("code", "", "the same secret word on both computers")
	limit := flag.Duration("time", 5*time.Minute, "how long to try")
	flag.Parse()
	if *code == "" {
		fmt.Println("usage: p2p-probe --code <the same word on both computers>")
		os.Exit(2)
	}
	os.Exit(run("probe:"+*code, *limit))
}

func run(track string, limit time.Duration) int {
	ctx, cancel := context.WithTimeout(context.Background(), limit)
	defer cancel()
	dir, err := os.MkdirTemp("", "p2p-probe")
	if err != nil {
		say("RESULT: %v", err)
		return 1
	}
	defer os.RemoveAll(dir)
	key, _, err := crypto.GenerateEd25519Key(rand.Reader)
	if err != nil {
		say("RESULT: %v", err)
		return 1
	}
	sound := make([]byte, size)
	_, _ = rand.Read(sound)
	path := filepath.Join(dir, "sound.mp3")
	if err := os.WriteFile(path, sound, 0o600); err != nil {
		say("RESULT: %v", err)
		return 1
	}
	n, err := node.NewSwitch(node.Config{PrivKey: key, Library: content.Open(filepath.Join(dir, "shared"))})
	if err != nil {
		say("RESULT: %v", err)
		return 1
	}
	defer n.Stop()
	n.SetInternetSharing(true)
	if _, err := n.Share(ctx, sdk.SharedFile{Path: path, Title: "probe", Format: "mp3", Keys: []string{track}}); err != nil {
		say("RESULT: %v", err)
		return 1
	}
	if err := n.SetNetwork(sdk.Network{Internet: true}); err != nil {
		say("RESULT: %v", err)
		return 1
	}

	result, seen := "the other computer was not found", ""
	for ctx.Err() == nil {
		if now := ways(n.InternetAddrs()); now != seen {
			seen = now
			say("this computer is reached %s", now)
		}
		got, err := n.Lookup(ctx, []string{track})
		if err == nil && len(got.Offers) == 0 && got.Unreachable > 0 {
			result = "the other computer is there, but only through a relay or not at all (not fit for music)"
			say("found the other computer, no direct connection, trying on")
		}
		for _, o := range got.Offers {
			from := time.Now()
			if err := n.Download(ctx, o.File, filepath.Join(dir, "got.mp3"), nil); err != nil {
				result = "connected, but the file did not come through"
				say("%s: %v", result, err)
				continue
			}
			say("RESULT: DIRECT, 5 MB in %.1f s", time.Since(from).Seconds())
			say("waiting a minute for the other computer to finish")
			select {
			case <-time.After(time.Minute):
			case <-ctx.Done():
			}
			return 0
		}
		select {
		case <-time.After(3 * time.Second):
		case <-ctx.Done():
		}
	}
	say("RESULT: %s", result)
	return 1
}
