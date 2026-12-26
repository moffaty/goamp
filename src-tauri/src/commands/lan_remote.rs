//! Commands of the phone remote, see `crate::lan_remote`.

#[cfg(desktop)]
pub use computer::*;
#[cfg(mobile)]
pub use phone::*;

#[cfg(desktop)]
mod computer {
    use crate::db::Db;
    use crate::lan_remote::server::{Host, Hub, Identity, Phone};
    use crate::lan_remote::{Cmd, Item, Playing, PORT};
    use mdns_sd::{ServiceDaemon, ServiceInfo};
    use std::sync::{Arc, Mutex};
    use tauri::{AppHandle, Emitter, Manager, State};

    const ENABLED: &str = "lan_remote";
    const IDENTITY: &str = "lan_remote_identity";
    const PHONES: &str = "lan_remote_phones";
    const SERVICE: &str = "_goamp-remote._tcp.local.";

    #[derive(Default)]
    pub struct LanRemote {
        hub: Arc<Hub>,
        mdns: Mutex<Option<ServiceDaemon>>,
    }

    struct App(AppHandle);

    impl Host for App {
        fn phones(&self) -> Vec<Phone> {
            phones(&self.0.state::<Db>())
        }
        fn save_phones(&self, phones: Vec<Phone>) {
            save(&self.0.state::<Db>(), &phones);
        }
        fn ask(&self, id: u32, name: &str, code: &str) {
            crate::tray::show_main(&self.0);
            let q = serde_json::json!({ "id": id, "name": name, "code": code });
            let _ = self.0.emit("lan-remote-ask", q);
        }
        fn ask_over(&self, id: u32) {
            let _ = self.0.emit("lan-remote-ask-over", id);
        }
        fn command(&self, cmd: Cmd) {
            let _ = self.0.emit("lan-remote-cmd", cmd);
        }
        fn connected(&self, names: Vec<String>) {
            let _ = self.0.emit("lan-remote-connected", names);
        }
    }

    fn phones(db: &Db) -> Vec<Phone> {
        db.get_setting(PHONES)
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save(db: &Db, phones: &[Phone]) {
        db.set_setting(PHONES, &serde_json::to_string(phones).unwrap_or_default());
    }

    fn enabled(db: &Db) -> bool {
        db.get_setting(ENABLED).as_deref() == Some("1")
    }

    fn identity(db: &Db) -> Result<Identity, String> {
        if let Some(me) = db
            .get_setting(IDENTITY)
            .and_then(|s| serde_json::from_str(&s).ok())
        {
            return Ok(me);
        }
        let me = Identity::new()?;
        let json = serde_json::to_string(&me).map_err(|e| e.to_string())?;
        db.set_setting(IDENTITY, &json);
        Ok(me)
    }

    fn computer_name() -> String {
        gethostname::gethostname().to_string_lossy().into_owned()
    }

    /// Opens the port and announces it, when the setting is on.
    pub async fn start(app: &AppHandle) -> Result<(), String> {
        let (db, remote) = (app.state::<Db>(), app.state::<LanRemote>());
        if !enabled(&db) || remote.hub.port().is_some() {
            return Ok(());
        }
        let me = identity(&db)?;
        let name = computer_name();
        let host = Arc::new(App(app.clone()));
        let port = remote.hub.start(host, &me, name.clone(), PORT).await?;
        match announce(&me.id, &name, port) {
            Ok(d) => *remote.mdns.lock().unwrap_or_else(|e| e.into_inner()) = Some(d),
            // The phone can still connect by address.
            Err(e) => eprintln!("[lan_remote] not announced: {e}"),
        }
        Ok(())
    }

    fn announce(id: &str, name: &str, port: u16) -> Result<ServiceDaemon, String> {
        let daemon = ServiceDaemon::new().map_err(|e| e.to_string())?;
        let info = ServiceInfo::new(
            SERVICE,
            name,
            &format!("goamp-{id}.local."),
            "",
            port,
            &[("v", "1"), ("id", id)][..],
        )
        .map_err(|e| e.to_string())?
        .enable_addr_auto();
        daemon.register(info).map_err(|e| e.to_string())?;
        Ok(daemon)
    }

    fn stop(remote: &LanRemote) {
        remote.hub.stop();
        let daemon = remote.mdns.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(d) = daemon {
            // Says goodbye to the network before it ends.
            let _ = d.shutdown();
        }
    }

    #[derive(serde::Serialize)]
    pub struct PhoneRow {
        id: String,
        name: String,
        connected: bool,
    }

    #[derive(serde::Serialize)]
    pub struct Status {
        enabled: bool,
        name: String,
        /// `192.168.1.5:47474`, for typing on the phone.
        address: Option<String>,
        phones: Vec<PhoneRow>,
    }

    /// The address of this computer in the network it uses. Nothing is sent.
    fn my_address() -> Option<std::net::IpAddr> {
        let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
        s.connect("192.0.2.1:9").ok()?;
        Some(s.local_addr().ok()?.ip())
    }

    #[tauri::command]
    pub fn lan_remote_status(db: State<'_, Db>, remote: State<'_, LanRemote>) -> Status {
        Status {
            enabled: enabled(&db),
            name: computer_name(),
            address: remote
                .hub
                .port()
                .and_then(|p| Some(format!("{}:{p}", my_address()?))),
            phones: phones(&db)
                .into_iter()
                .map(|p| PhoneRow {
                    connected: remote.hub.is_connected(&p.id),
                    id: p.id,
                    name: p.name,
                })
                .collect(),
        }
    }

    #[tauri::command]
    pub async fn lan_remote_set_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
        app.state::<Db>()
            .set_setting(ENABLED, if enabled { "1" } else { "0" });
        if !enabled {
            stop(&app.state::<LanRemote>());
            return Ok(());
        }
        let started = start(&app).await;
        if started.is_err() {
            app.state::<Db>().set_setting(ENABLED, "0");
        }
        started
    }

    #[tauri::command]
    pub fn lan_remote_forget(db: State<'_, Db>, remote: State<'_, LanRemote>, id: String) {
        let left: Vec<Phone> = phones(&db).into_iter().filter(|p| p.id != id).collect();
        save(&db, &left);
        remote.hub.disconnect(Some(id));
    }

    #[tauri::command]
    pub fn lan_remote_answer(remote: State<'_, LanRemote>, id: u32, allow: bool) {
        remote.hub.answer(id, allow);
    }

    #[tauri::command]
    pub fn lan_remote_state(remote: State<'_, LanRemote>, playing: Playing) {
        remote.hub.set_state(playing);
    }

    #[tauri::command]
    pub fn lan_remote_queue(remote: State<'_, LanRemote>, items: Vec<Item>) {
        remote.hub.set_queue(items);
    }
}

#[cfg(mobile)]
mod phone {
    use crate::lan_remote::client::{run, Computer};
    use crate::lan_remote::Cmd;
    use std::net::IpAddr;
    use std::path::PathBuf;
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Manager, State};
    use tokio::sync::mpsc;

    #[derive(Default)]
    pub struct LanClient(Mutex<Option<mpsc::Sender<Cmd>>>);

    /// Android leaves this folder out of backups: the tokens stay on the phone.
    fn file(app: &AppHandle) -> Result<PathBuf, String> {
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let dir = dir.join("no_backup");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir.join("computers.json"))
    }

    fn known(app: &AppHandle) -> Vec<Computer> {
        file(app)
            .ok()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    fn save(app: &AppHandle, list: &[Computer]) -> Result<(), String> {
        let json = serde_json::to_vec(list).map_err(|e| e.to_string())?;
        std::fs::write(file(app)?, json).map_err(|e| e.to_string())
    }

    #[derive(serde::Serialize)]
    pub struct Known {
        id: String,
        name: String,
        host: String,
        port: u16,
    }

    #[tauri::command]
    pub fn remote_known(app: AppHandle) -> Vec<Known> {
        known(&app)
            .into_iter()
            .map(|c| Known {
                id: c.id,
                name: c.name,
                host: c.host,
                port: c.port,
            })
            .collect()
    }

    #[tauri::command]
    pub fn remote_forget(app: AppHandle, id: String) -> Result<(), String> {
        let left: Vec<Computer> = known(&app).into_iter().filter(|c| c.id != id).collect();
        save(&app, &left)
    }

    /// Computers that announce themselves in this network.
    #[tauri::command]
    pub async fn remote_find(app: AppHandle) -> Result<serde_json::Value, String> {
        crate::android::find_computers(&app).await
    }

    /// Connects to a known computer by `id`, or asks a new one for permission.
    /// What happens next comes as `remote` events.
    #[tauri::command]
    pub async fn remote_connect(
        app: AppHandle,
        client: State<'_, LanClient>,
        host: String,
        port: u16,
        id: Option<String>,
    ) -> Result<(), String> {
        let host: IpAddr = host.parse().map_err(|_| "not an address".to_string())?;
        let computer = id.and_then(|id| known(&app).into_iter().find(|c| c.id == id));
        let name = crate::android::device_name(&app).await;
        let (tx, rx) = mpsc::channel(32);
        *client.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
        let (keep, tell) = (app.clone(), app.clone());
        tauri::async_runtime::spawn(run(
            host,
            port,
            name,
            computer,
            rx,
            move |c| {
                let mut list = known(&keep);
                list.retain(|x| x.id != c.id);
                list.push(c);
                if let Err(e) = save(&keep, &list) {
                    eprintln!("[remote] not saved: {e}");
                }
            },
            move |event| {
                let _ = tell.emit("remote", event);
            },
        ));
        Ok(())
    }

    #[tauri::command]
    pub fn remote_send(client: State<'_, LanClient>, cmd: Cmd) {
        if let Some(tx) = &*client.0.lock().unwrap_or_else(|e| e.into_inner()) {
            // Full means the connection is stuck: old taps are not worth keeping.
            let _ = tx.try_send(cmd);
        }
    }

    #[tauri::command]
    pub fn remote_close(client: State<'_, LanClient>) {
        *client.0.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}
