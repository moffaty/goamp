/// GOAMP node sidecar management.
///
/// Spawns `goamp-node --mode=client --api-port=7472` as a Tauri sidecar
/// and reads its stdout for the `ready:PORT` signal before considering it up.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

/// Holds the spawned node process so Tauri can kill it on shutdown.
pub struct NodeProcess {
    child: Mutex<Option<CommandChild>>,
    /// Stopped on purpose: it is not started again by itself.
    stopped: AtomicBool,
}

impl NodeProcess {
    pub fn new() -> Self {
        NodeProcess {
            child: Mutex::new(None),
            stopped: AtomicBool::new(false),
        }
    }

    pub fn set(&self, child: CommandChild) {
        *self.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
    }

    pub fn kill(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        crate::node_addr::set_port(0);
        if let Some(child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = child.kill();
        }
    }
}

/// Stop the node sidecar. Called before an update installs, because a
/// running `goamp-node.exe` locks its file and the Windows installer fails.
/// Also runs on app exit (see `lib.rs`).
#[tauri::command]
pub fn node_stop(state: tauri::State<'_, NodeProcess>) {
    state.kill();
}

/// Start the node again after an update that did not install.
#[tauri::command]
pub fn node_start(app: AppHandle) -> Result<(), String> {
    let state = app.state::<NodeProcess>();
    if state.stopped.swap(false, Ordering::SeqCst) {
        start_node(&app)?;
    }
    Ok(())
}

/// The wait before start number `failures + 1`: 2 s, 4 s … up to 5 minutes.
fn restart_delay(failures: u32) -> Duration {
    Duration::from_secs((1u64 << failures.clamp(1, 9)).min(300))
}

/// Starts a node that ended by itself again, each time later.
fn restart(app: &AppHandle, failures: u32) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(restart_delay(failures)).await;
        if app.state::<NodeProcess>().stopped.load(Ordering::SeqCst) {
            return;
        }
        if let Err(e) = launch(&app, failures) {
            eprintln!("[goamp] failed to restart node sidecar: {e}");
            restart(&app, failures + 1);
        }
    });
}

/// Spawn the goamp-node sidecar.
/// Reads stdout until it sees `ready:PORT`, then returns.
/// Call this from the Tauri setup hook.
pub fn start_node(app: &AppHandle) -> Result<(), String> {
    launch(app, 0)
}

fn launch(app: &AppHandle, failures: u32) -> Result<(), String> {
    // Unify storage: the node keeps its SQLite store, identity key, plugins and
    // archive under <app_data_dir>/node — the same app-data folder that holds
    // goamp.db. Without this the node would default to ~/.goamp, leaving the two
    // binaries' state disconnected.
    let node_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?
        .join("node");
    std::fs::create_dir_all(&node_dir).map_err(|e| format!("create node data dir: {e}"))?;
    let data_dir_arg = format!("--data-dir={}", node_dir.display());

    let api_port_arg = format!("--api-port={}", crate::node_addr::PREFERRED_PORT);
    let sidecar = app
        .shell()
        .sidecar("goamp-node")
        .map_err(|e| format!("sidecar not found: {e}"))?
        .args([
            "--mode=client",
            "--with-parent",
            &api_port_arg,
            &data_dir_arg,
        ])
        .env("GOAMP_NODE_TOKEN", crate::node_addr::token());

    let (mut rx, child) = sidecar
        .spawn()
        .map_err(|e| format!("spawn goamp-node: {e}"))?;

    // Store the process handle so we can kill it on shutdown
    app.state::<NodeProcess>().set(child);

    // Spawn a task to forward node stdout/stderr to Tauri logs
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        use tauri_plugin_shell::process::CommandEvent;
        let started = Instant::now();
        while let Some(event) = rx.recv().await {
            match event {
                CommandEvent::Stdout(line) => {
                    let text = String::from_utf8_lossy(&line);
                    eprintln!("[goamp-node] {text}");
                    // Emit to frontend so TypeScript knows the node is ready
                    if let Some(port) = text.trim().strip_prefix("ready:") {
                        crate::node_addr::set_port(port.parse().unwrap_or(0));
                        let _ = app_handle.emit("goamp-node:ready", text.trim().to_string());
                    }
                }
                CommandEvent::Stderr(line) => {
                    eprintln!("[goamp-node stderr] {}", String::from_utf8_lossy(&line));
                }
                CommandEvent::Error(e) => {
                    eprintln!("[goamp-node error] {e}");
                }
                CommandEvent::Terminated(status) => {
                    eprintln!("[goamp-node] terminated with {:?}", status);
                    if !app_handle
                        .state::<NodeProcess>()
                        .stopped
                        .load(Ordering::SeqCst)
                    {
                        crate::node_addr::set_port(0);
                        // One that ran for a while starts counting anew.
                        let fresh = started.elapsed() > Duration::from_secs(600);
                        restart(&app_handle, if fresh { 1 } else { failures + 1 });
                    }
                    break;
                }
                _ => {}
            }
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_wait_before_a_restart_grows_to_five_minutes() {
        let secs: Vec<u64> = [1, 2, 3, 8, 9, 40]
            .map(|n| restart_delay(n).as_secs())
            .to_vec();
        assert_eq!(secs, [2, 4, 8, 256, 300, 300]);
    }
}
