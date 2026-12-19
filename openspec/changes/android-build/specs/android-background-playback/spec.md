## Purpose

Lets music keep playing on Android when the user leaves GOAMP or turns the screen off, and lets them control it from the notification shade, the lock screen and headphones.

## ADDED Requirements

### Requirement: Playback continues in the background

While a track is playing, the system SHALL keep playing when the app goes to the background or the screen turns off, and SHALL move on to the next track (including autoplay and radio) without the app being in front. Android SHALL NOT stop playback for battery reasons while it is playing.

#### Scenario: Screen off
- **WHEN** a track is playing and the user turns the screen off
- **THEN** the track keeps playing and the next one starts when it ends

#### Scenario: Other app in front
- **WHEN** the user switches to another app during playback
- **THEN** playback continues

#### Scenario: Paused in the background
- **WHEN** playback is paused and the app has been in the background for a while
- **THEN** Android may stop the app, and on reopening it the playlist and position are restored

### Requirement: Media notification and lock-screen controls

During playback the system SHALL show a media notification with the track title, artist and artwork when available, and previous, play/pause and next controls. The same controls SHALL appear on the lock screen. Dismissing the notification while paused SHALL stop the background service.

#### Scenario: Pause from the notification
- **WHEN** the user taps pause in the notification
- **THEN** playback pauses and the player shows it as paused

#### Scenario: Track change updates the notification
- **WHEN** the next track starts
- **THEN** the notification shows the new title and artist

### Requirement: Headphones and audio focus

The system SHALL respond to headphone buttons and Bluetooth play/pause/next/previous. It SHALL pause when headphones are unplugged, pause for a phone call and resume after it, and lower its volume or pause when another app takes audio focus, following Android audio-focus rules.

#### Scenario: Headphones unplugged
- **WHEN** wired or Bluetooth headphones disconnect during playback
- **THEN** playback pauses instead of continuing on the speaker

#### Scenario: Incoming call
- **WHEN** a call comes in during playback
- **THEN** playback pauses and resumes when the call ends
