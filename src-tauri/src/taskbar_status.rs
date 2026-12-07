use std::{cell::Cell, sync::OnceLock};
use tauri::{image::Image, AppHandle, Manager, WebviewWindow};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, WPARAM},
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{RegisterWindowMessageW, WM_NCDESTROY},
    },
};

#[derive(Clone, Copy)]
pub enum Status {
    Idle,
    Working,
    Unread,
    WorkingUnread,
    Attention,
}

impl Status {
    pub fn parse(status: &str) -> Option<Self> {
        match status {
            "idle" => Some(Self::Idle),
            "working" => Some(Self::Working),
            "unread" => Some(Self::Unread),
            "working-unread" => Some(Self::WorkingUnread),
            "attention" => Some(Self::Attention),
            _ => None,
        }
    }

    fn apply(self, window: &WebviewWindow) -> tauri::Result<()> {
        let png: &[u8] = match self {
            Self::Idle => return window.set_overlay_icon(None),
            Self::Working => include_bytes!("../icons/taskbar-working.png"),
            Self::Unread => include_bytes!("../icons/taskbar-unread.png"),
            Self::WorkingUnread => include_bytes!("../icons/taskbar-working-unread.png"),
            Self::Attention => include_bytes!("../icons/taskbar-attention.png"),
        };
        window.set_overlay_icon(Some(Image::from_bytes(png)?))
    }
}

thread_local! {
    static STATUS: Cell<Status> = const { Cell::new(Status::Idle) };
}
static BUTTON_CREATED: OnceLock<u32> = OnceLock::new();

pub fn update(app: &AppHandle, status: Status) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        STATUS.set(status);
        for label in ["chats", "workspace"] {
            if let Some(window) = handle.get_webview_window(label) {
                if window.is_visible().unwrap_or(false) {
                    let _ = status.apply(&window);
                }
            }
        }
    });
}

// Explorer sends this when a window gains a taskbar button, including after
// the window is shown again or Explorer restarts. Replay the latest badge then.
pub fn watch(window: &WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let created = *BUTTON_CREATED.get_or_init(|| {
        let name: Vec<u16> = "TaskbarButtonCreated\0".encode_utf16().collect();
        unsafe { RegisterWindowMessageW(name.as_ptr()) }
    });
    if created == 0 {
        return;
    }
    let data = Box::into_raw(Box::new(window.clone()));
    // Install on the owning UI thread. The subclass owns data until WM_NCDESTROY.
    unsafe {
        if SetWindowSubclass(hwnd.0, Some(taskbar_message), 0, data as usize) == 0 {
            drop(Box::from_raw(data));
        }
    }
}

unsafe extern "system" fn taskbar_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    data: usize,
) -> LRESULT {
    let window = data as *mut WebviewWindow;
    if message == WM_NCDESTROY {
        RemoveWindowSubclass(hwnd, Some(taskbar_message), id);
        drop(Box::from_raw(window));
    } else if BUTTON_CREATED.get() == Some(&message) {
        let window = (*window).clone();
        let _ = STATUS.get().apply(&window);
    }
    DefSubclassProc(hwnd, message, wparam, lparam)
}
