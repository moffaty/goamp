//! Verification harness (L1): drives the gate's commands over the real IPC path
//! on Tauri's MockRuntime. See
//! docs/superpowers/specs/2026-08-23-verification-harness-design.md
pub mod golden;
pub mod harness;
pub mod registration;
pub mod scenarios;
pub mod stand;
pub mod tempdirs;
