package node_test

import (
	"context"
	"testing"
	"time"

	"github.com/goamp/sdk/sdk/archive"
	"github.com/stretchr/testify/require"
)

// What was stored in an earlier run is found again once sharing goes on.
func TestArchivedTracksAreAnnouncedWhenSharingGoesOn(t *testing.T) {
	ctx := context.Background()
	arch := archive.New(t.TempDir(), 0)
	require.NoError(t, arch.Store(ctx, "youtube:old", []byte("audio")))

	server := newContentNode(t, arch)
	client := newContentNode(t, archive.New(t.TempDir(), 0))
	server.SetSharing(false)
	connectWithRetry(t, client, server)
	server.SetSharing(true)

	require.Eventually(t, func() bool {
		data, err := client.GetContent(ctx, "youtube:old")
		return err == nil && string(data) == "audio"
	}, 20*time.Second, 200*time.Millisecond)
}
