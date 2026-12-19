## Purpose

Gives GOAMP on Android the same YouTube and SoundCloud search and playback as desktop, without a separate executable, and keeps the extractor current when the sites change.

## ADDED Requirements

### Requirement: Search and play from YouTube and SoundCloud on Android

On Android the system SHALL search YouTube and SoundCloud, play results, import albums and playlists by URL, and resolve autoplay and radio tracks, with the same results and errors the desktop build shows for the same query. Commands the frontend calls SHALL be the same on both platforms.

#### Scenario: Search returns results
- **WHEN** the user searches "twenty one pilots" on Android with the network up
- **THEN** a list of YouTube results with title, channel, duration and thumbnail appears

#### Scenario: A result plays
- **WHEN** the user taps a search result
- **THEN** the track is added to the playlist and starts playing within a few seconds on a normal mobile connection

#### Scenario: Offline
- **WHEN** the user searches with no network
- **THEN** the search window shows a network error instead of an empty list

### Requirement: The extractor stays current

The system SHALL check for a newer extractor at most once a day and install it only after verifying its integrity, and SHALL update immediately and retry once when playback fails with an error that means the extractor is out of date, as the desktop build does with yt-dlp.

#### Scenario: Site change fixed by an update
- **WHEN** playback fails because the extractor is outdated and a newer one is available
- **THEN** the system installs the newer extractor and the track plays on the retry

#### Scenario: Tampered download
- **WHEN** a downloaded extractor update fails its integrity check
- **THEN** it is discarded and the installed extractor keeps working

### Requirement: Downloads stay in app storage

Tracks the user downloads on Android SHALL be stored in app-specific storage and SHALL appear in the GOAMP library. Exporting a track to shared Music storage SHALL happen only when the user asks for it.

#### Scenario: Download a track
- **WHEN** the user downloads a search result
- **THEN** the file is saved in GOAMP's storage and plays offline from the library
