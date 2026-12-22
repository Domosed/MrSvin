// One tray icon per agent: its mark inside a ring that shows what is left of the
// usage limit. The service decides which agents appear (tray-usage.mjs); without
// any, the app's own nose icon returns.
use std::cell::RefCell;
use tauri::{
    image::Image,
    menu::Menu,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle,
};
use windows_sys::Win32::{
    System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD},
    UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSMICON},
};

// Windows remembers "always show this icon" by creation order, so every icon is
// created on each start, in this order, and only hidden while it is not needed.
const AGENTS: [&str; 4] = ["claude", "claude2", "codex", "antigravity"];
const SAMPLES: u32 = 8;
const RING: f32 = 0.125;
const MARK: f32 = 0.56;

type Shown = (u32, String, bool, u32);

thread_local! {
    static SHOWN: RefCell<[Option<Shown>; AGENTS.len()]> = const { RefCell::new([const { None }; AGENTS.len()]) };
}

fn tray_id(agent: &str) -> String {
    format!("usage-{agent}")
}

fn light_taskbar() -> bool {
    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
    let name = wide("SystemUsesLightTheme");
    let (mut value, mut size) = (0u32, 4u32);
    let result = unsafe {
        RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), (&mut value as *mut u32).cast(), &mut size)
    };
    result == 0 && value != 0
}

fn mark(agent: &str) -> &'static [u8] {
    match agent {
        "codex" => include_bytes!("../icons/tray-codex.png"),
        "antigravity" => include_bytes!("../icons/tray-antigravity.png"),
        _ => include_bytes!("../icons/tray-claude.png"),
    }
}

fn mark_color(agent: &str, light: bool) -> [f32; 3] {
    match (agent, light) {
        ("claude", false) => [232., 149., 111.],
        ("claude", true) => [201., 100., 66.],
        ("codex", false) => [255., 255., 255.],
        ("codex", true) => [32., 32., 32.],
        (_, false) => [104., 168., 245.],
        (_, true) => [37., 99., 190.],
    }
}

fn ring_color(left: u32, light: bool) -> [f32; 3] {
    match (left, light) {
        (50.., false) => [74., 222., 128.],
        (50.., true) => [22., 163., 74.],
        (20.., false) => [250., 204., 21.],
        (20.., true) => [202., 138., 4.],
        (_, false) => [255., 77., 77.],
        (_, true) => [220., 38., 38.],
    }
}

fn render(agent: &str, left: u32, size: u32, light: bool) -> tauri::Result<Vec<u8>> {
    let mask = Image::from_bytes(mark(agent))?;
    let (ring, tint) = (ring_color(left, light), mark_color(agent, light));
    let side = (size * SAMPLES) as f32;
    // Colour and coverage at one point; the icon spans -0.5..0.5 with y down.
    let sample = |x: f32, y: f32| -> ([f32; 3], f32) {
        let distance = x.hypot(y);
        if (0.49 - RING..=0.49).contains(&distance) {
            let turn = (x.atan2(-y) / std::f32::consts::TAU).rem_euclid(1.0);
            return if turn * 100.0 < left as f32 { (ring, 1.0) } else { ([128.; 3], 0.6) };
        }
        let (u, v) = (x / MARK + 0.5, y / MARK + 0.5);
        if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
            return (tint, 0.0);
        }
        let (column, row) = ((u * mask.width() as f32) as u32, (v * mask.height() as f32) as u32);
        (tint, mask.rgba()[((row * mask.width() + column) * 4 + 3) as usize] as f32 / 255.0)
    };
    let mut pixels = Vec::with_capacity((size * size * 4) as usize);
    for row in 0..size {
        for column in 0..size {
            let (mut color, mut alpha) = ([0f32; 3], 0f32);
            for index in 0..SAMPLES * SAMPLES {
                let x = (column * SAMPLES + index % SAMPLES) as f32 + 0.5;
                let y = (row * SAMPLES + index / SAMPLES) as f32 + 0.5;
                let (sampled, cover) = sample(x / side - 0.5, y / side - 0.5);
                alpha += cover;
                for channel in 0..3 {
                    color[channel] += sampled[channel] * cover;
                }
            }
            for channel in color {
                pixels.push(if alpha > 0.0 { (channel / alpha).round() as u8 } else { 0 });
            }
            pixels.push((alpha / (SAMPLES * SAMPLES) as f32 * 255.0).round() as u8);
        }
    }
    Ok(pixels)
}

pub fn create(app: &AppHandle, menu: &Menu<tauri::Wry>) -> tauri::Result<()> {
    for agent in AGENTS {
        // Menu events are handled once, by the app's own tray icon.
        TrayIconBuilder::with_id(tray_id(agent))
            .menu(menu)
            .show_menu_on_left_click(false)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                    crate::reveal(tray.app_handle(), "chats");
                }
            })
            .build(app)?
            .set_visible(false)?;
    }
    Ok(())
}

pub fn update(app: &AppHandle, event: &serde_json::Value) {
    let items: Vec<(String, u32, String)> = event["items"].as_array().into_iter().flatten().filter_map(|item| {
        Some((item["id"].as_str()?.to_owned(), item["left"].as_u64()?.min(100) as u32, item["title"].as_str()?.to_owned()))
    }).collect();
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let (light, size) = (light_taskbar(), unsafe { GetSystemMetrics(SM_CXSMICON) }.clamp(16, 64) as u32);
        SHOWN.with_borrow_mut(|shown| {
            for (index, agent) in AGENTS.iter().enumerate() {
                let Some(tray) = handle.tray_by_id(&tray_id(agent)) else { continue };
                let next = items.iter().find(|item| item.0 == *agent).map(|item| (item.1, item.2.clone(), light, size));
                if next == shown[index] {
                    continue;
                }
                let applied = match &next {
                    Some((left, title, ..)) => render(agent, *left, size, light)
                        .and_then(|pixels| tray.set_icon(Some(Image::new_owned(pixels, size, size))))
                        .and_then(|()| tray.set_tooltip(Some(title)))
                        .and_then(|()| tray.set_visible(true)),
                    None => tray.set_visible(false),
                };
                // Explorer may refuse while the taskbar starts; the service repeats the message.
                if applied.is_ok() {
                    shown[index] = next;
                }
            }
            if let Some(nose) = handle.tray_by_id(crate::TRAY_ID) {
                let _ = nose.set_visible(shown.iter().all(Option::is_none));
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::{render, AGENTS};

    fn pixel(pixels: &[u8], size: u32, x: u32, y: u32) -> [u8; 4] {
        let at = ((y * size + x) * 4) as usize;
        pixels[at..at + 4].try_into().unwrap()
    }

    #[test]
    fn the_ring_empties_clockwise_and_changes_color() {
        let half = render("codex", 50, 32, false).unwrap();
        assert_eq!(pixel(&half, 32, 29, 16), [74, 222, 128, 255]); // right: left over
        assert_eq!(pixel(&half, 32, 2, 16), [128, 128, 128, 153]); // left: used
        assert_eq!(pixel(&half, 32, 0, 0)[3], 0);
        assert_eq!(pixel(&render("codex", 49, 32, false).unwrap(), 32, 29, 16), [250, 204, 21, 255]);
        assert_eq!(pixel(&render("codex", 19, 32, false).unwrap(), 32, 18, 2)[..3], [255, 77, 77]);
        assert_eq!(pixel(&render("codex", 0, 32, false).unwrap(), 32, 18, 2)[..3], [128, 128, 128]);
    }

    #[test]
    fn every_mark_is_drawn_at_each_tray_size() {
        for agent in AGENTS {
            for size in [16, 20, 24, 32] {
                for light in [false, true] {
                    let pixels = render(agent, 100, size, light).unwrap();
                    assert_eq!(pixels.len() as u32, size * size * 4);
                    let middle = size * 3 / 10..size * 7 / 10;
                    assert!(middle.clone().any(|y| middle.clone().any(|x| pixel(&pixels, size, x, y)[3] > 150)), "{agent} {size}");
                }
            }
        }
        // MRMAK_TRAY_PREVIEW=<folder> writes raw RGBA files for a visual check.
        if let Ok(folder) = std::env::var("MRMAK_TRAY_PREVIEW") {
            for agent in AGENTS {
                for (left, light) in [(100, false), (92, false), (60, false), (35, false), (12, false), (60, true), (12, true)] {
                    std::fs::write(format!("{folder}/{agent}-{left}-{light}.rgba"), render(agent, left, 24, light).unwrap()).unwrap();
                }
            }
        }
    }
}
