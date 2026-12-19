//! L1 scenarios: sequences of real commands over the real IPC path, each
//! asserting an observable consequence rather than a response shape.
//!
//! One file per subsystem. A scenario that only proves a command is
//! reachable belongs in `verify::golden` as a contract instead — this
//! module is for behaviour.

mod charts;
mod playlists;
mod scrobble;
