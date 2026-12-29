#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod app;
mod audio;
mod cache;
mod icons;
mod models;
mod theme;
mod track_order;
mod widgets;

use eframe::egui;

fn build_app_icon() -> egui::IconData {
    // Crisp 64x64 procedural Deep Space + Saenz Blue/Green icon (zero external asset dependency)
    let size: usize = 64;
    let mut rgba = vec![0u8; size * size * 4];
    for y in 0..size {
        for x in 0..size {
            let dx = x as f32 - 31.5;
            let dy = y as f32 - 31.5;
            let dist = (dx * dx + dy * dy).sqrt();
            let idx = (y * size + x) * 4;

            if dist > 31.0 {
                rgba[idx..idx + 4].copy_from_slice(&[0, 0, 0, 0]);
                continue;
            }

            // Outer ring gradient (saenz blue -> green)
            let t = ((x + y) as f32 / (2.0 * size as f32)).clamp(0.0, 1.0);
            if dist > 26.5 {
                let r = (0.0 * (1.0 - t) + 0.0 * t) as u8;
                let g = (102.0 * (1.0 - t) + 255.0 * t) as u8;
                let b = (255.0 * (1.0 - t) + 102.0 * t) as u8;
                rgba[idx..idx + 4].copy_from_slice(&[r, g, b, 255]);
            } else if dist < 8.5 {
                // Center play glow
                rgba[idx..idx + 4].copy_from_slice(&[0, 102, 255, 255]);
            } else if (dist - 17.5).abs() < 1.6 {
                // Vinyl groove accent
                rgba[idx..idx + 4].copy_from_slice(&[43, 130, 255, 175]);
            } else {
                // Deep space background
                rgba[idx..idx + 4].copy_from_slice(&[8, 13, 27, 255]);
            }
        }
    }
    egui::IconData {
        rgba,
        width: size as u32,
        height: size as u32,
    }
}

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("Black Music")
            .with_inner_size([1200.0, 760.0])
            .with_min_inner_size([840.0, 560.0])
            .with_icon(build_app_icon()),
        ..Default::default()
    };

    eframe::run_native(
        "Black Music",
        options,
        Box::new(|cc| Ok(Box::new(app::BlackMusicApp::new(cc)))),
    )
}
