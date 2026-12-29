use std::sync::Arc;

use egui::{Color32, CornerRadius, FontData, FontDefinitions, FontFamily, Margin, Stroke, Style, Visuals};

pub const BG_DEEP: Color32 = Color32::from_rgb(5, 8, 17);             // #050811
pub const BG_SIDEBAR: Color32 = Color32::from_rgb(8, 13, 27);         // #080D1B
pub const BG_CARD: Color32 = Color32::from_rgb(13, 20, 38);           // #0D1426
pub const BG_CARD_SOFT: Color32 = Color32::from_rgb(11, 17, 33);
pub const BG_HOVER: Color32 = Color32::from_rgb(19, 30, 58);          // #131E3A
pub const BORDER_SUBTLE: Color32 = Color32::from_rgba_premultiplied(255, 255, 255, 18);
pub const BORDER_ACCENT: Color32 = Color32::from_rgba_premultiplied(0, 102, 255, 95);
pub const ACCENT_BLUE: Color32 = Color32::from_rgb(0, 102, 255);      // #0066FF
pub const ACCENT_BLUE_BRIGHT: Color32 = Color32::from_rgb(43, 130, 255); // #2B82FF
pub const ACCENT_BLUE_LIGHT: Color32 = Color32::from_rgb(147, 197, 253); // #93C5FD
pub const ACCENT_GREEN: Color32 = Color32::from_rgb(0, 255, 102);     // #00FF66
pub const TEXT_MAIN: Color32 = Color32::from_rgb(243, 244, 246);      // #F3F4F6
pub const TEXT_MUTED: Color32 = Color32::from_rgb(156, 163, 175);     // #9CA3AF
pub const TEXT_DIM: Color32 = Color32::from_rgb(107, 114, 128);
pub const DANGER: Color32 = Color32::from_rgb(244, 63, 94);
pub const AMBER: Color32 = Color32::from_rgb(245, 158, 11);

pub fn apply_saenz_theme(ctx: &egui::Context) {
    install_macos_sf_fonts(ctx);

    let mut visuals = Visuals::dark();
    visuals.panel_fill = BG_DEEP;
    visuals.window_fill = BG_CARD;
    visuals.extreme_bg_color = Color32::from_rgb(7, 11, 22);
    visuals.faint_bg_color = BG_SIDEBAR;
    visuals.override_text_color = Some(TEXT_MAIN);
    visuals.window_corner_radius = CornerRadius::same(14);
    visuals.menu_corner_radius = CornerRadius::same(10);

    visuals.selection.bg_fill = Color32::from_rgba_unmultiplied(0, 102, 255, 75);
    visuals.selection.stroke = Stroke::new(1.0_f32, ACCENT_BLUE_BRIGHT);

    visuals.widgets.noninteractive.bg_fill = BG_CARD;
    visuals.widgets.noninteractive.weak_bg_fill = BG_CARD;
    visuals.widgets.noninteractive.bg_stroke = Stroke::new(1.0_f32, BORDER_SUBTLE);
    visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0_f32, TEXT_MAIN);
    visuals.widgets.noninteractive.corner_radius = CornerRadius::same(10);

    visuals.widgets.inactive.bg_fill = Color32::from_rgb(14, 22, 42);
    visuals.widgets.inactive.weak_bg_fill = Color32::from_rgb(14, 22, 42);
    visuals.widgets.inactive.bg_stroke = Stroke::new(1.0_f32, BORDER_SUBTLE);
    visuals.widgets.inactive.fg_stroke = Stroke::new(1.0_f32, TEXT_MAIN);
    visuals.widgets.inactive.corner_radius = CornerRadius::same(10);

    visuals.widgets.hovered.bg_fill = BG_HOVER;
    visuals.widgets.hovered.weak_bg_fill = BG_HOVER;
    visuals.widgets.hovered.bg_stroke = Stroke::new(1.0_f32, ACCENT_BLUE);
    visuals.widgets.hovered.fg_stroke = Stroke::new(1.0_f32, Color32::WHITE);
    visuals.widgets.hovered.corner_radius = CornerRadius::same(10);

    visuals.widgets.active.bg_fill = ACCENT_BLUE;
    visuals.widgets.active.weak_bg_fill = ACCENT_BLUE;
    visuals.widgets.active.bg_stroke = Stroke::new(1.0_f32, ACCENT_BLUE_BRIGHT);
    visuals.widgets.active.fg_stroke = Stroke::new(1.0_f32, Color32::WHITE);
    visuals.widgets.active.corner_radius = CornerRadius::same(10);

    let mut style = Style {
        visuals,
        ..Default::default()
    };
    style.spacing.item_spacing = egui::vec2(8.0, 8.0);
    style.spacing.button_padding = egui::vec2(12.0, 6.0);
    style.spacing.window_margin = Margin::same(18);
    style.spacing.scroll = egui::style::ScrollStyle::floating();
    style.interaction.selectable_labels = false;

    ctx.set_style(style);
}

/// Loads native Apple San Francisco (SF Pro + SF Mono) on macOS for crisp Apple Music typography.
fn install_macos_sf_fonts(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();

    let proportional_candidates = [
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/SFCompact.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
    ];
    for path in proportional_candidates {
        if let Ok(bytes) = std::fs::read(path) {
            fonts
                .font_data
                .insert("sf_pro".to_owned(), Arc::new(FontData::from_owned(bytes)));
            fonts
                .families
                .entry(FontFamily::Proportional)
                .or_default()
                .insert(0, "sf_pro".to_owned());
            break;
        }
    }

    let mono_candidates = ["/System/Library/Fonts/SFNSMono.ttf"];
    for path in mono_candidates {
        if let Ok(bytes) = std::fs::read(path) {
            fonts
                .font_data
                .insert("sf_mono".to_owned(), Arc::new(FontData::from_owned(bytes)));
            fonts
                .families
                .entry(FontFamily::Monospace)
                .or_default()
                .insert(0, "sf_mono".to_owned());
            break;
        }
    }

    ctx.set_fonts(fonts);
}

pub fn seed_color(seed: &str) -> Color32 {
    let mut hash: u32 = 2166136261;
    for b in seed.as_bytes() {
        hash ^= *b as u32;
        hash = hash.wrapping_mul(16777619);
    }
    let palette = [
        Color32::from_rgb(16, 72, 168),
        Color32::from_rgb(18, 114, 92),
        Color32::from_rgb(38, 60, 148),
        Color32::from_rgb(20, 96, 132),
        Color32::from_rgb(78, 52, 148),
        Color32::from_rgb(24, 92, 116),
        Color32::from_rgb(18, 120, 76),
        Color32::from_rgb(44, 72, 134),
    ];
    palette[(hash as usize) % palette.len()]
}

pub fn parse_hex_color(hex: &str) -> Color32 {
    let clean = hex.trim().trim_start_matches('#');
    if clean.len() == 6 {
        if let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&clean[0..2], 16),
            u8::from_str_radix(&clean[2..4], 16),
            u8::from_str_radix(&clean[4..6], 16),
        ) {
            return Color32::from_rgb(r, g, b);
        }
    }
    ACCENT_BLUE
}

pub fn card_frame() -> egui::Frame {
    egui::Frame::new()
        .fill(BG_CARD)
        .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
        .corner_radius(CornerRadius::same(16))
        .inner_margin(Margin::same(16))
}

pub fn hero_banner_frame() -> egui::Frame {
    egui::Frame::new()
        .fill(Color32::from_rgb(12, 22, 44))
        .stroke(Stroke::new(1.0_f32, BORDER_ACCENT))
        .corner_radius(CornerRadius::same(18))
        .inner_margin(Margin::same(20))
}
