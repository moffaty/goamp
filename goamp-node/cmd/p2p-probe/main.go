// p2p-probe answers one question: can two computers in different networks find
// each other and pass a track without a server of ours? Run it with the same
// --code on both. It is the internet half of the node itself, meets through the
// public IPFS network and prints no addresses.
package main

import (
	"context"
	"crypto/rand"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/goamp/sdk/sdk/archive"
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
	arch := archive.New(dir, 1)
	sound := make([]byte, size)
	_, _ = rand.Read(sound)
	if err := arch.Store(ctx, track, sound); err != nil {
		say("RESULT: %v", err)
		return 1
	}
	n, err := node.NewInternet(node.Config{PrivKey: key, Archive: arch})
	if err != nil {
		say("RESULT: %v", err)
		return 1
	}
	defer n.Stop()
	if err := n.Start(ctx); err != nil {
		say("RESULT: %v", err)
		return 1
	}
	n.SetSharing(true)

	result, seen, last := "the other computer was not found", "", ""
	for ctx.Err() == nil {
		if now := ways(n.AddrInfo().Addrs); now != seen {
			seen = now
			say("in the public network: %d peers; this computer is reached %s", len(n.Peers()), now)
		}
		ps, _ := n.FindProviders(ctx, track)
		for _, p := range ps {
			if p == n.ID() {
				continue
			}
			from := time.Now()
			got, err := n.FetchContent(ctx, p, track)
			if err == nil && len(got) == size {
				sec := time.Since(from).Seconds()
				say("RESULT: DIRECT, 5 MB in %.1f s with the connection", sec)
				say("waiting a minute for the other computer to finish")
				select {
				case <-time.After(time.Minute):
				case <-ctx.Done():
				}
				return 0
			}
			why := "it answered without the track"
			if errors.Is(err, node.ErrRelayOnly) {
				why = "reached only through a relay (fit for messages, not for music)"
			} else if err != nil {
				why = "not reached"
			}
			if result = why; why != last {
				last = why
				say("found the other computer: %s, trying on", why)
			}
		}
		select {
		case <-time.After(3 * time.Second):
		case <-ctx.Done():
		}
	}
	say("RESULT: %s", result)
	return 1
}
