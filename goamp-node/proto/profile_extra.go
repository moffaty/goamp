// Hand-written supplement to goamp.pb.go — regenerate with protoc when available.
// TasteProfile's MoodCentroids, TopTracks and GeneratedAt are not in the proto
// descriptor, so profiles travel between peers as JSON (see sdk/node/pubsub.go).
package proto

import "encoding/json"

// TopTrack is one of the user's most played tracks, for community charts.
type TopTrack struct {
	CanonicalID string `json:"canonical_id"`
	Artist      string `json:"artist"`
	Title       string `json:"title"`
	PlayCount   int32  `json:"play_count"`
}

// MarshalJSON writes a pair as the app does: ["hashA","hashB"].
func (x *ListenPair) MarshalJSON() ([]byte, error) {
	return json.Marshal([2]string{x.GetTrackHashA(), x.GetTrackHashB()})
}

// UnmarshalJSON reads a pair as the app writes it: ["hashA","hashB"].
func (x *ListenPair) UnmarshalJSON(data []byte) error {
	var pair [2]string
	if err := json.Unmarshal(data, &pair); err != nil {
		return err
	}
	x.TrackHashA, x.TrackHashB = pair[0], pair[1]
	return nil
}

// MoodCentroid holds a normalized tag-space centroid vector for a mood channel.
type MoodCentroid struct {
	Vec        []float32 `json:"vec"`
	TrackCount int32     `json:"track_count"`
	UpdatedAt  int64     `json:"updated_at"`
}

func (x *MoodCentroid) GetVec() []float32    { return x.Vec }
func (x *MoodCentroid) GetTrackCount() int32 { return x.TrackCount }
func (x *MoodCentroid) GetUpdatedAt() int64  { return x.UpdatedAt }
