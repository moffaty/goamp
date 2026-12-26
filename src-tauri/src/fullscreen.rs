//! Full screen over the Windows taskbar.
//!
//! The app's window is always maximized, and a maximized window without a
//! frame is kept off the taskbar whatever its size. Tauri makes the window
//! full screen when the page asks for it; here it also stops counting as
//! maximized until then. Leaving full screen maximizes it again by itself.

#[tauri::command]
pub fn cover_taskbar(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        // Does nothing when Tauri was first; otherwise it has to come before
        // the change below, because it remembers how to go back.
        window.set_fullscreen(true).map_err(|e| e.to_string())?;
        let w = window.clone();
        window
            .run_on_main_thread(move || {
                if w.is_fullscreen().unwrap_or(false) {
                    if let Ok(hwnd) = w.hwnd() {
                        fill_monitor(hwnd);
                    }
                }
            })
            .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = window;
    Ok(())
}

#[cfg(windows)]
fn fill_monitor(hwnd: windows::Win32::Foundation::HWND) {
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetWindowLongW, SetWindowPos, GWL_STYLE, SWP_FRAMECHANGED, SWP_NOZORDER,
        WS_MAXIMIZE,
    };
    let mut info = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return;
        }
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        SetWindowLongW(hwnd, GWL_STYLE, style & !(WS_MAXIMIZE.0 as i32));
        let r = info.rcMonitor;
        let _ = SetWindowPos(
            hwnd,
            None,
            r.left,
            r.top,
            r.right - r.left,
            r.bottom - r.top,
            SWP_NOZORDER | SWP_FRAMECHANGED,
        );
    }
}
