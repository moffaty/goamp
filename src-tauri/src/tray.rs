use std::collections::HashMap;

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry,
};

const TRAY_ID: &str = "main";

/// Menu ids with the labels shown until the window sends its own language.
const ITEMS: [(&str, &str); 7] = [
    ("show", "Show GOAMP"),
    ("play_pause", "Play/Pause"),
    ("next", "Next"),
    ("prev", "Previous"),
    ("toggle_aot", "Keep above other windows"),
    ("toggle_bottom", "Send behind other windows"),
    ("quit", "Quit GOAMP"),
];

/// The menu items, kept so their labels can follow the interface language.
struct TrayItems(Vec<MenuItem<Wry>>);

/// Bring the player back: from the tray, a second launch, or the macOS Dock.
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let mut items = Vec::new();
    let menu = Menu::new(app)?;
    for (id, label) in ITEMS {
        let item = MenuItem::with_id(app, id, label, true, None::<&str>)?;
        menu.append(&item)?;
        items.push(item);
    }
    app.manage(TrayItems(items));

    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("GOAMP");
    // Without an icon the tray entry is there but nobody can see it.
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.on_menu_event(|app, event| match event.id().as_ref() {
        "show" => show_main(app),
        "quit" => {
            // The window saves the queue first.
            emit_media_action(app, "quit");
            let handle = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(500));
                handle.exit(0);
            });
        }
        id => emit_media_action(app, id),
    })
    .on_tray_icon_event(|tray, event| {
        if let TrayIconEvent::Click {
            button: MouseButton::Left,
            button_state: MouseButtonState::Up,
            ..
        } = event
        {
            show_main(tray.app_handle());
        }
    })
    .build(app)?;

    Ok(())
}

fn emit_media_action(app: &AppHandle, action: &str) {
    let _ = app.emit("media-action", action);
}

/// Update tray tooltip with current track info
#[tauri::command]
pub fn update_tray_tooltip(app: AppHandle, text: String) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(&text));
    }
}

/// Labels of the tray menu in the interface language, by menu id.
#[tauri::command]
pub fn set_tray_labels(app: AppHandle, labels: HashMap<String, String>) {
    let Some(items) = app.try_state::<TrayItems>() else {
        return;
    };
    for item in &items.0 {
        if let Some(label) = labels.get(item.id().as_ref()) {
            let _ = item.set_text(label);
        }
    }
}
