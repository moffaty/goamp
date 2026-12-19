## Purpose

The Android build of GOAMP: the same player as on desktop, laid out for a phone screen and driven by touch, with features that only make sense on desktop hidden rather than broken.

## ADDED Requirements

### Requirement: GOAMP installs and runs on Android

The system SHALL be installable as an APK on Android 8.0 (API 26) or newer on arm64 devices and SHALL start into the player with the current default skin. An x86_64 build SHALL exist for the emulator.

#### Scenario: First start on a phone
- **WHEN** a user installs the APK and opens GOAMP for the first time
- **THEN** the player opens with an empty playlist and the welcome window, as on desktop

#### Scenario: Data survives an update
- **WHEN** a newer APK is installed over an older one
- **THEN** playlists, listening history, settings and the chosen skin are kept

### Requirement: Phone layout

On a screen narrower than the desktop player stack, the system SHALL scale the player windows up to fill the screen width with whole skin pixels, stack the main window, equalizer and playlist vertically, and open GOAMP windows (search, lyrics, settings and the rest) one at a time over the player at full width. A GOAMP window SHALL have a visible close control and SHALL close with the Android back gesture. The desktop layout SHALL NOT change.

#### Scenario: Player fills the width
- **WHEN** GOAMP opens on a 1080 px wide phone screen
- **THEN** the main window, equalizer and playlist are stacked, scaled by a whole factor, and span the screen width

#### Scenario: Back closes the open window
- **WHEN** the search window is open and the user makes the back gesture
- **THEN** the search window closes and the player stays open

#### Scenario: Back on the player
- **WHEN** no GOAMP window is open and the user makes the back gesture
- **THEN** the app goes to the background and playback continues

### Requirement: Touch input

Every control that works with a mouse on desktop SHALL work by touch on Android: a tap acts as a click, a drag moves sliders (seek, volume, balance, equalizer bands) and scrolls lists, and a long press opens the context menu that a right-click opens on desktop.

#### Scenario: Seek by dragging
- **WHEN** the user drags the position slider in the main window
- **THEN** playback jumps to the released position

#### Scenario: Long press opens the GOAMP menu
- **WHEN** the user long-presses the main window
- **THEN** the GOAMP menu opens, as on a right-click on desktop

### Requirement: Desktop-only features are hidden

On Android the system SHALL NOT offer features that cannot work there: global media-key shortcuts, the click-through transparent window, opening a folder by drag-and-drop, and the desktop updater. Menu items and shortcuts for them SHALL be absent, not disabled with an error.

#### Scenario: No desktop updater
- **WHEN** GOAMP starts on Android
- **THEN** it does not run the desktop update check and does not show the desktop "Update and restart" window

#### Scenario: Opening music on the phone
- **WHEN** the user chooses to open local music on Android
- **THEN** the system file picker opens for audio files and folders, and the chosen tracks are added to the playlist
