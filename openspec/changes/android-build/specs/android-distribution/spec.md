## Purpose

Ships the Android build as a signed APK with every GOAMP release and tells Android users when a newer version is out, since the desktop updater does not work there.

## ADDED Requirements

### Requirement: Signed APK in every release

Each tagged release SHALL include an arm64 APK signed with the project's release key, next to the desktop installers, with a SHA-256 checksum. The key SHALL stay the same across releases so a new APK installs over the old one.

#### Scenario: Release contains the APK
- **WHEN** a version tag is pushed and the release build finishes
- **THEN** the draft release contains `GOAMP_<version>_arm64.apk` and its checksum

#### Scenario: Update over an installed copy
- **WHEN** a user installs the APK of a newer release over an older one
- **THEN** Android accepts it as an update of the same app

### Requirement: New version notice on Android

On start, and at most once a day after that, the Android build SHALL check the latest published GitHub release. When it is newer than the installed version, it SHALL show a notice beside the player with the new version and a button that opens the APK download. It SHALL NOT install anything by itself. Draft releases and pre-releases SHALL be ignored.

#### Scenario: Newer release published
- **WHEN** version 0.2.1 is published and the phone runs 0.2.0
- **THEN** GOAMP shows "GOAMP 0.2.1 is ready" with a "Download" button that opens the APK link

#### Scenario: Up to date
- **WHEN** the installed version is the latest published one
- **THEN** no notice appears

#### Scenario: Check fails
- **WHEN** the release check fails because the network is down
- **THEN** no notice or error is shown and the next start tries again
