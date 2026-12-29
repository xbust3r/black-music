use egui::{Color32, CornerRadius, Margin, Stroke, Style, Visuals};

pub const BG_DEEP: Color32 = Color32::from_rgb(5, 8, 17);       // #050811
pub const BG_SIDEBAR: Color32 = Color32::from_rgb(8, 13, 27);   // #080D1B
pub const BG_CARD: Color32 = Color32::from_rgb(13, 20, 38);     // #0D1426
pub const BG_HOVER: Color32 = Color32::from_rgb(18, 28, 54);    // #121C36
pub const BORDER_SUBTLE: Color32 = Color32::from_rgb(28, 40, 72);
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
    let mut visuals = Visuals::dark();
    visuals.panel_fill = BG_DEEP;
    visuals.window_fill = BG_CARD;
    visuals.extreme_bg_color = Color32::from_rgb(3, 5, 12);
    visuals.faint_bg_color = BG_SIDEBAR;
    visuals.override_text_color = Some(TEXT_MAIN);

    visuals.selection.bg_fill = Color32::from_rgba_unmultiplied(0, 102, 255, 70);
    visuals.selection.stroke = Stroke::new(1.0_f32, ACCENT_BLUE_BRIGHT);

    visuals.widgets.noninteractive.bg_fill = BG_CARD;
    visuals.widgets.noninteractive.weak_bg_fill = BG_CARD;
    visuals.widgets.noninteractive.bg_stroke = Stroke::new(1.0_f32, BORDER_SUBTLE);
    visuals.widgets.noninteractive.fg_stroke = Stroke::new(1.0_f32, TEXT_MAIN);
    visuals.widgets.noninteractive.corner_radius = CornerRadius::same(10);

    visuals.widgets.inactive.bg_fill = BG_CARD;
    visuals.widgets.inactive.weak_bg_fill = Color32::from_rgb(15, 23, 44);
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
    style.spacing.window_margin = Margin::same(16);
    style.interaction.selectable_labels = false;

    ctx.set_style(style);
}

pub fn seed_color(seed: &str) -> Color32 {
    let mut hash: u32 = 2166136261;
    for b in seed.as_bytes() {
        hash ^= *b as u32;
        hash = hash.wrapping_mul(16777619);
    }
    let palette = [
        Color32::from_rgb(16, 78, 178),
        Color32::from_rgb(18, 118, 92),
        Color32::from_rgb(38, 64, 150),
        Color32::from_rgb(20, 102, 134),
        Color32::from_rgb(82, 54, 156),
        Color32::from_rgb(26, 98, 118),
        Color32::from_rgb(18, 128, 78),
        Color32::from_rgb(48, 76, 138),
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
        .corner_radius(CornerRadius::same(14))
        .inner_margin(Margin::same(14))
}

pub fn active_card_frame() -> egui::Frame {
    egui::Frame::new()
        .fill(Color32::from_rgba_unmultiplied(0, 102, 255, 30))
        .stroke(Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(0, 102, 255, 110)))
        .corner_radius(CornerRadius::same(12))
        .inner_margin(Margin::symmetric(12, 8))
}
