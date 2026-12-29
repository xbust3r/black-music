use egui::{
    pos2, vec2, Color32, CornerRadius, CursorIcon, FontId, Response, Sense, Stroke, Ui, Vec2,
};

use crate::icons::{paint_icon, Icon};
use crate::theme::{
    ACCENT_BLUE, ACCENT_BLUE_BRIGHT, ACCENT_GREEN, BG_CARD, BG_HOVER, BORDER_SUBTLE, TEXT_MAIN,
    TEXT_MUTED,
};

/// Crisp vector icon button with subtle circular hover highlight (Apple Music / Spotify feel).
pub fn icon_button(
    ui: &mut Ui,
    icon: Icon,
    icon_size: f32,
    hit_size: f32,
    color: Color32,
    hover_color: Color32,
    tooltip: &str,
) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(hit_size), Sense::click());
    let resp = resp.on_hover_cursor(CursorIcon::PointingHand);

    if resp.hovered() {
        ui.painter().circle_filled(
            rect.center(),
            hit_size * 0.5,
            Color32::from_rgba_unmultiplied(255, 255, 255, 16),
        );
    }

    let icon_rect = egui::Rect::from_center_size(rect.center(), Vec2::splat(icon_size));
    paint_icon(
        ui.painter(),
        icon_rect,
        icon,
        if resp.hovered() { hover_color } else { color },
    );

    if !tooltip.is_empty() {
        resp.on_hover_text(tooltip)
    } else {
        resp
    }
}

/// Primary circular Play/Pause button with subtle Saenz blue glow.
pub fn play_circle_button(
    ui: &mut Ui,
    diameter: f32,
    is_playing: bool,
    is_loading: bool,
    accent: Color32,
    icon_color: Color32,
) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(diameter), Sense::click());
    let resp = resp.on_hover_cursor(CursorIcon::PointingHand);

    let r = diameter * 0.5;
    let scale = if resp.is_pointer_button_down_on() {
        0.94
    } else if resp.hovered() {
        1.05
    } else {
        1.0
    };

    // Soft outer glow
    ui.painter().circle_filled(
        rect.center(),
        r * scale + 3.0,
        Color32::from_rgba_unmultiplied(accent.r(), accent.g(), accent.b(), if resp.hovered() { 55 } else { 32 }),
    );
    ui.painter().circle_filled(rect.center(), r * scale, accent);

    if is_loading {
        ui.painter().text(
            rect.center(),
            egui::Align2::CENTER_CENTER,
            "···",
            FontId::proportional(diameter * 0.36),
            icon_color,
        );
    } else {
        let icon = if is_playing { Icon::Pause } else { Icon::Play };
        let icon_rect = egui::Rect::from_center_size(
            rect.center() + if is_playing { vec2(0.0, 0.0) } else { vec2(diameter * 0.03, 0.0) },
            Vec2::splat(diameter * 0.48),
        );
        paint_icon(ui.painter(), icon_rect, icon, icon_color);
    }

    resp
}

/// Sleek Apple Music / Spotify pill button with optional leading vector icon.
pub fn pill_button(
    ui: &mut Ui,
    icon: Option<Icon>,
    label: &str,
    fill: Color32,
    hover_fill: Color32,
    text_color: Color32,
    border: Option<Color32>,
    height: f32,
) -> Response {
    let font = FontId::proportional(12.5);
    let galley = ui
        .painter()
        .layout_no_wrap(label.to_string(), font.clone(), text_color);
    let icon_space = if icon.is_some() { 18.0 } else { 0.0 };
    let pad_x = 14.0;
    let width = pad_x * 2.0 + icon_space + galley.size().x;

    let (rect, resp) = ui.allocate_exact_size(vec2(width, height), Sense::click());
    let resp = resp.on_hover_cursor(CursorIcon::PointingHand);

    let bg = if resp.hovered() { hover_fill } else { fill };
    let cr = CornerRadius::same((height * 0.5) as u8);
    ui.painter().rect_filled(rect, cr, bg);
    if let Some(bc) = border {
        ui.painter()
            .rect_stroke(rect, cr, Stroke::new(1.0_f32, bc), egui::StrokeKind::Inside);
    }

    let mut x = rect.left() + pad_x;
    if let Some(ic) = icon {
        let ir = egui::Rect::from_center_size(pos2(x + 6.5, rect.center().y), Vec2::splat(13.0));
        paint_icon(ui.painter(), ir, ic, text_color);
        x += icon_space;
    }
    ui.painter().galley(
        pos2(x, rect.center().y - galley.size().y * 0.5),
        galley,
        text_color,
    );

    resp
}

/// Custom lightsaber gradient progress/volume bar (replaces raw egui::Slider!).
/// Returns `(changed, new_value, is_dragging, drag_stopped)`.
pub fn lightsaber_bar(
    ui: &mut Ui,
    width: f32,
    value: f32,
    max_val: f32,
    enabled: bool,
    bar_height: f32,
) -> (bool, f32, bool, bool) {
    let hit_height = 20.0;
    let (rect, resp) = ui.allocate_exact_size(
        vec2(width.max(40.0), hit_height),
        if enabled { Sense::click_and_drag() } else { Sense::hover() },
    );
    let resp = if enabled {
        resp.on_hover_cursor(CursorIcon::PointingHand)
    } else {
        resp
    };

    let safe_max = max_val.max(0.0001);
    let mut frac = (value / safe_max).clamp(0.0, 1.0);
    let mut changed = false;

    if enabled && (resp.clicked() || resp.dragged()) {
        if let Some(pointer) = resp.interact_pointer_pos() {
            frac = ((pointer.x - rect.left()) / rect.width()).clamp(0.0, 1.0);
            changed = true;
        }
    }

    let active = enabled && (resp.hovered() || resp.dragged());
    let track_h = if active { bar_height + 1.5 } else { bar_height };
    let cy = rect.center().y;
    let track_rect = egui::Rect::from_min_max(
        pos2(rect.left(), cy - track_h * 0.5),
        pos2(rect.right(), cy + track_h * 0.5),
    );
    let cr = CornerRadius::same((track_h * 0.5).ceil() as u8);

    // Background track
    ui.painter()
        .rect_filled(track_rect, cr, Color32::from_rgb(26, 39, 72));

    // Gradient filled track (segmented smooth blue -> cyan -> green)
    let fill_w = track_rect.width() * frac;
    if fill_w > 0.5 {
        let segments = 16usize;
        for i in 0..segments {
            let t0 = i as f32 / segments as f32;
            let t1 = (i + 1) as f32 / segments as f32;
            let x0 = track_rect.left() + fill_w * t0;
            let x1 = track_rect.left() + fill_w * t1;
            let mix = (t0 + t1) * 0.5 * frac;
            let col = lerp_color(ACCENT_BLUE, ACCENT_GREEN, mix);
            let seg_rect = egui::Rect::from_min_max(
                pos2(x0, track_rect.top()),
                pos2(x1.min(track_rect.left() + fill_w), track_rect.bottom()),
            );
            let seg_cr = if i == 0 {
                CornerRadius {
                    nw: cr.nw,
                    sw: cr.sw,
                    ne: 0,
                    se: 0,
                }
            } else if i + 1 == segments {
                CornerRadius {
                    nw: 0,
                    sw: 0,
                    ne: cr.ne,
                    se: cr.se,
                }
            } else {
                CornerRadius::ZERO
            };
            ui.painter().rect_filled(seg_rect, seg_cr, col);
        }
    }

    // Thumb knob on hover / drag
    if active {
        let thumb_x = track_rect.left() + fill_w;
        let thumb_r = if resp.dragged() { 6.5 } else { 5.5 };
        ui.painter().circle_filled(
            pos2(thumb_x, cy),
            thumb_r + 2.5,
            Color32::from_rgba_unmultiplied(0, 102, 255, 70),
        );
        ui.painter()
            .circle_filled(pos2(thumb_x, cy), thumb_r, Color32::WHITE);
    }

    let new_value = frac * max_val;
    (changed, new_value, resp.dragged(), resp.drag_stopped())
}

/// Sidebar navigation row with crisp vector icon + optional counter pill.
pub fn sidebar_nav_item(
    ui: &mut Ui,
    icon: Icon,
    label: &str,
    active: bool,
    accent: Color32,
    badge: Option<(usize, Color32)>,
) -> Response {
    let height = 34.0;
    let width = ui.available_width();
    let (rect, resp) = ui.allocate_exact_size(vec2(width, height), Sense::click());
    let resp = resp.on_hover_cursor(CursorIcon::PointingHand);

    let bg = if active {
        Color32::from_rgba_unmultiplied(accent.r(), accent.g(), accent.b(), 26)
    } else if resp.hovered() {
        Color32::from_rgba_unmultiplied(255, 255, 255, 10)
    } else {
        Color32::TRANSPARENT
    };
    let cr = CornerRadius::same(9);
    ui.painter().rect_filled(rect, cr, bg);

    if active {
        // Left accent indicator pill (Apple Music / Spotify style)
        let ind = egui::Rect::from_min_max(
            pos2(rect.left() + 2.0, rect.top() + 7.0),
            pos2(rect.left() + 5.0, rect.bottom() - 7.0),
        );
        ui.painter().rect_filled(ind, CornerRadius::same(2), accent);
    }

    let icon_color = if active {
        accent
    } else if resp.hovered() {
        TEXT_MAIN
    } else {
        TEXT_MUTED
    };
    let text_color = if active || resp.hovered() {
        Color32::WHITE
    } else {
        TEXT_MUTED
    };

    let ir = egui::Rect::from_center_size(pos2(rect.left() + 22.0, rect.center().y), Vec2::splat(15.5));
    paint_icon(ui.painter(), ir, icon, icon_color);

    let galley = ui.painter().layout_no_wrap(
        label.to_string(),
        FontId::proportional(13.0),
        text_color,
    );
    ui.painter().galley(
        pos2(rect.left() + 39.0, rect.center().y - galley.size().y * 0.5),
        galley,
        text_color,
    );

    if let Some((cnt, bcol)) = badge {
        let btext = cnt.to_string();
        let bgalley = ui
            .painter()
            .layout_no_wrap(btext, FontId::monospace(10.5), bcol);
        let bw = bgalley.size().x + 12.0;
        let bh = 18.0;
        let brect = egui::Rect::from_min_size(
            pos2(rect.right() - bw - 8.0, rect.center().y - bh * 0.5),
            vec2(bw, bh),
        );
        ui.painter().rect_filled(
            brect,
            CornerRadius::same(9),
            Color32::from_rgba_unmultiplied(bcol.r(), bcol.g(), bcol.b(), 30),
        );
        ui.painter().galley(
            pos2(
                brect.center().x - bgalley.size().x * 0.5,
                brect.center().y - bgalley.size().y * 0.5,
            ),
            bgalley,
            bcol,
        );
    }

    resp
}

/// Clean search field pill with leading vector magnifying glass and clear button.
pub fn search_bar(ui: &mut Ui, query: &mut String, width: f32) -> bool {
    let mut changed = false;
    egui::Frame::new()
        .fill(BG_CARD)
        .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
        .corner_radius(CornerRadius::same(16))
        .inner_margin(egui::Margin::symmetric(10, 4))
        .show(ui, |ui| {
            ui.set_width(width);
            ui.horizontal(|ui| {
                let (ir, _) = ui.allocate_exact_size(Vec2::splat(14.0), Sense::hover());
                paint_icon(ui.painter(), ir, Icon::Search, TEXT_MUTED);
                let resp = ui.add_sized(
                    [width - 44.0, 22.0],
                    egui::TextEdit::singleline(query)
                        .frame(false)
                        .hint_text("Buscar canciones, artistas o álbumes..."),
                );
                if resp.changed() {
                    changed = true;
                }
                if !query.is_empty() {
                    let (cr, cresp) = ui.allocate_exact_size(Vec2::splat(16.0), Sense::click());
                    let cresp = cresp.on_hover_cursor(CursorIcon::PointingHand);
                    paint_icon(
                        ui.painter(),
                        cr,
                        Icon::Close,
                        if cresp.hovered() { Color32::WHITE } else { TEXT_MUTED },
                    );
                    if cresp.clicked() {
                        query.clear();
                        changed = true;
                    }
                }
            });
        });
    changed
}

pub fn lerp_color(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    Color32::from_rgb(
        (a.r() as f32 + (b.r() as f32 - a.r() as f32) * t) as u8,
        (a.g() as f32 + (b.g() as f32 - a.g() as f32) * t) as u8,
        (a.b() as f32 + (b.b() as f32 - a.b() as f32) * t) as u8,
    )
}

pub fn secondary_pill(ui: &mut Ui, icon: Option<Icon>, label: &str) -> Response {
    pill_button(
        ui,
        icon,
        label,
        BG_CARD,
        BG_HOVER,
        TEXT_MAIN,
        Some(BORDER_SUBTLE),
        32.0,
    )
}

pub fn primary_pill(ui: &mut Ui, icon: Option<Icon>, label: &str) -> Response {
    pill_button(
        ui,
        icon,
        label,
        ACCENT_BLUE,
        ACCENT_BLUE_BRIGHT,
        Color32::WHITE,
        None,
        32.0,
    )
}
