// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Started to look into a file, not to play.
    #[cfg(desktop)]
    if let Some(code) = goamp_lib::audio_check::run_if_asked() {
        std::process::exit(code);
    }
    goamp_lib::run()
}
