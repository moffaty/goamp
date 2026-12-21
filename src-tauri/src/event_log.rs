//! The local event log: what went wrong (and other notable events) on this
//! machine, one JSON object per line, in the app's log folder.
//!
//! The frontend batches entries and sends them here (`log_append`); this side
//! only stores them. Nothing leaves the machine from here: sending the log to
//! a server is a separate, opt-in sink on the frontend.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::Manager;

const FILE: &str = "events.jsonl";
const OLD_FILE: &str = "events.1.jsonl";
/// The log is cut at this size; the previous file is kept as `events.1.jsonl`.
const MAX_BYTES: u64 = 1024 * 1024;
/// One call stores at most this many entries; a runaway loop cannot fill the disk.
const MAX_ENTRIES: usize = 200;
/// A longer entry is cut, so one huge stack trace cannot crowd out the rest.
const MAX_LINE: usize = 8 * 1024;

fn log_dir<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_log_dir().map_err(|e| e.to_string())
}

/// Appends `entries` to `dir/events.jsonl`, starting a new file when it has grown past `MAX_BYTES`.
pub(crate) fn append_to(dir: &Path, entries: &[serde_json::Value]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = dir.join(FILE);
    if fs::metadata(&path)
        .map(|m| m.len() > MAX_BYTES)
        .unwrap_or(false)
    {
        let _ = fs::rename(&path, dir.join(OLD_FILE));
    }
    let mut out = String::new();
    for entry in entries.iter().take(MAX_ENTRIES) {
        let mut line = serde_json::to_string(entry).map_err(|e| e.to_string())?;
        if line.len() > MAX_LINE {
            let mut cut = MAX_LINE;
            while !line.is_char_boundary(cut) {
                cut -= 1;
            }
            line = serde_json::json!({ "truncated": &line[..cut] }).to_string();
        }
        out.push_str(&line);
        out.push('\n');
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut f| f.write_all(out.as_bytes()))
        .map_err(|e| e.to_string())
}

/// Stores a batch of log entries from the frontend.
#[tauri::command]
pub fn log_append<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    entries: Vec<serde_json::Value>,
) -> Result<(), String> {
    append_to(&log_dir(&app)?, &entries)
}

/// Where the log lives, for "Open log folder" and bug reports.
#[tauri::command]
pub fn log_folder<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Result<String, String> {
    let dir = log_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("goamp-event-log-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn appends_one_line_per_entry() {
        let dir = temp_dir("append");
        append_to(&dir, &[json!({"event":"a"}), json!({"event":"b"})]).unwrap();
        append_to(&dir, &[json!({"event":"c"})]).unwrap();
        let text = fs::read_to_string(dir.join(FILE)).unwrap();
        let events: Vec<String> = text
            .lines()
            .map(|l| {
                serde_json::from_str::<serde_json::Value>(l).unwrap()["event"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect();
        assert_eq!(events, ["a", "b", "c"]);
    }

    #[test]
    fn starts_a_new_file_past_the_size_limit() {
        let dir = temp_dir("rotate");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(FILE), vec![b'x'; (MAX_BYTES + 1) as usize]).unwrap();
        append_to(&dir, &[json!({"event":"fresh"})]).unwrap();
        assert!(fs::metadata(dir.join(OLD_FILE)).unwrap().len() > MAX_BYTES);
        assert!(fs::read_to_string(dir.join(FILE))
            .unwrap()
            .contains("fresh"));
    }

    #[test]
    fn caps_entries_and_line_length() {
        let dir = temp_dir("caps");
        let many: Vec<_> = (0..MAX_ENTRIES + 50).map(|i| json!({ "i": i })).collect();
        append_to(&dir, &many).unwrap();
        let long = json!({ "message": "é".repeat(MAX_LINE) });
        append_to(&dir, &[long]).unwrap();
        let text = fs::read_to_string(dir.join(FILE)).unwrap();
        assert_eq!(text.lines().count(), MAX_ENTRIES + 1);
        let last = text.lines().last().unwrap();
        assert!(last.len() <= MAX_LINE + 32);
        assert!(serde_json::from_str::<serde_json::Value>(last)
            .unwrap()
            .get("truncated")
            .is_some());
    }
}
