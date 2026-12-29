use egui::{pos2, vec2, Color32, CornerRadius, Painter, Pos2, Rect, Shape, Stroke};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Icon {
    Home,
    Library,
    Heart,
    HeartFilled,
    Download,
    Clock,
    Settings,
    Search,
    ChevronLeft,
    ChevronDown,
    Play,
    Pause,
    SkipBack,
    SkipForward,
    Shuffle,
    Repeat,
    RepeatOne,
    Volume,
    VolumeMute,
    Bolt,
    Trash,
    Maximize,
    Refresh,
    Disc,
    User,
    Logout,
    Close,
    WifiOff,
}

/// Draws a crisp anti-aliased vector icon (SF Symbols / Lucide style) inside `rect`.
pub fn paint_icon(painter: &Painter, rect: Rect, icon: Icon, color: Color32) {
    let s = rect.width().min(rect.height());
    let c = rect.center();
    let sw = (s * 0.105).clamp(1.35, 2.2);
    let stroke = Stroke::new(sw, color);

    let pt = |nx: f32, ny: f32| -> Pos2 {
        pos2(c.x + (nx - 0.5) * s, c.y + (ny - 0.5) * s)
    };

    match icon {
        Icon::Home => {
            // Roof
            painter.line_segment([pt(0.14, 0.48), pt(0.50, 0.15)], stroke);
            painter.line_segment([pt(0.50, 0.15), pt(0.86, 0.48)], stroke);
            // House walls + floor
            painter.line_segment([pt(0.22, 0.43), pt(0.22, 0.84)], stroke);
            painter.line_segment([pt(0.78, 0.43), pt(0.78, 0.84)], stroke);
            painter.line_segment([pt(0.22, 0.84), pt(0.78, 0.84)], stroke);
            // Door
            painter.line_segment([pt(0.42, 0.84), pt(0.42, 0.58)], stroke);
            painter.line_segment([pt(0.42, 0.58), pt(0.58, 0.58)], stroke);
            painter.line_segment([pt(0.58, 0.58), pt(0.58, 0.84)], stroke);
        }
        Icon::Library => {
            // 3 vertical books / discs
            painter.line_segment([pt(0.22, 0.18), pt(0.22, 0.82)], stroke);
            painter.line_segment([pt(0.44, 0.18), pt(0.44, 0.82)], stroke);
            painter.line_segment([pt(0.64, 0.22), pt(0.82, 0.80)], stroke);
        }
        Icon::Heart | Icon::HeartFilled => {
            let pts = vec![
                pt(0.50, 0.83),
                pt(0.20, 0.55),
                pt(0.14, 0.38),
                pt(0.21, 0.22),
                pt(0.35, 0.18),
                pt(0.50, 0.31),
                pt(0.65, 0.18),
                pt(0.79, 0.22),
                pt(0.86, 0.38),
                pt(0.80, 0.55),
            ];
            if icon == Icon::HeartFilled {
                painter.add(Shape::convex_polygon(pts.clone(), color, Stroke::NONE));
                // Re-draw top lobes cleanly
                painter.circle_filled(pt(0.33, 0.35), s * 0.175, color);
                painter.circle_filled(pt(0.67, 0.35), s * 0.175, color);
                painter.add(Shape::convex_polygon(
                    vec![pt(0.17, 0.42), pt(0.83, 0.42), pt(0.50, 0.83)],
                    color,
                    Stroke::NONE,
                ));
            } else {
                painter.add(Shape::closed_line(pts, stroke));
            }
        }
        Icon::Download => {
            // Down arrow
            painter.line_segment([pt(0.50, 0.16), pt(0.50, 0.64)], stroke);
            painter.line_segment([pt(0.31, 0.46), pt(0.50, 0.65)], stroke);
            painter.line_segment([pt(0.69, 0.46), pt(0.50, 0.65)], stroke);
            // Tray
            painter.line_segment([pt(0.18, 0.68), pt(0.18, 0.82)], stroke);
            painter.line_segment([pt(0.18, 0.82), pt(0.82, 0.82)], stroke);
            painter.line_segment([pt(0.82, 0.82), pt(0.82, 0.68)], stroke);
        }
        Icon::Clock => {
            painter.circle_stroke(c, s * 0.36, stroke);
            painter.line_segment([c, pt(0.50, 0.28)], stroke);
            painter.line_segment([c, pt(0.66, 0.56)], stroke);
        }
        Icon::Settings => {
            painter.circle_stroke(c, s * 0.16, stroke);
            painter.circle_stroke(c, s * 0.32, Stroke::new(sw * 0.9, color));
            for i in 0..8 {
                let ang = (i as f32) * std::f32::consts::FRAC_PI_4;
                let p1 = c + vec2(ang.cos(), ang.sin()) * (s * 0.30);
                let p2 = c + vec2(ang.cos(), ang.sin()) * (s * 0.42);
                painter.line_segment([p1, p2], stroke);
            }
        }
        Icon::Search => {
            let center = pt(0.43, 0.43);
            painter.circle_stroke(center, s * 0.26, stroke);
            painter.line_segment([pt(0.62, 0.62), pt(0.84, 0.84)], Stroke::new(sw * 1.15, color));
        }
        Icon::ChevronLeft => {
            painter.line_segment([pt(0.62, 0.20), pt(0.32, 0.50)], stroke);
            painter.line_segment([pt(0.32, 0.50), pt(0.62, 0.80)], stroke);
        }
        Icon::ChevronDown => {
            painter.line_segment([pt(0.22, 0.36), pt(0.50, 0.66)], stroke);
            painter.line_segment([pt(0.50, 0.66), pt(0.78, 0.36)], stroke);
        }
        Icon::Play => {
            let tri = vec![pt(0.30, 0.19), pt(0.80, 0.50), pt(0.30, 0.81)];
            painter.add(Shape::convex_polygon(tri, color, Stroke::NONE));
        }
        Icon::Pause => {
            let w = s * 0.20;
            let h = s * 0.60;
            let r1 = Rect::from_center_size(pt(0.34, 0.50), vec2(w, h));
            let r2 = Rect::from_center_size(pt(0.66, 0.50), vec2(w, h));
            let cr = CornerRadius::same((w * 0.35).max(1.5) as u8);
            painter.rect_filled(r1, cr, color);
            painter.rect_filled(r2, cr, color);
        }
        Icon::SkipBack => {
            let bar = Rect::from_center_size(pt(0.24, 0.50), vec2(s * 0.12, s * 0.54));
            painter.rect_filled(bar, CornerRadius::same(2), color);
            let tri = vec![pt(0.78, 0.22), pt(0.32, 0.50), pt(0.78, 0.78)];
            painter.add(Shape::convex_polygon(tri, color, Stroke::NONE));
        }
        Icon::SkipForward => {
            let tri = vec![pt(0.22, 0.22), pt(0.68, 0.50), pt(0.22, 0.78)];
            painter.add(Shape::convex_polygon(tri, color, Stroke::NONE));
            let bar = Rect::from_center_size(pt(0.76, 0.50), vec2(s * 0.12, s * 0.54));
            painter.rect_filled(bar, CornerRadius::same(2), color);
        }
        Icon::Shuffle => {
            painter.line_segment([pt(0.16, 0.30), pt(0.38, 0.30)], stroke);
            painter.line_segment([pt(0.38, 0.30), pt(0.62, 0.70)], stroke);
            painter.line_segment([pt(0.62, 0.70), pt(0.84, 0.70)], stroke);
            painter.line_segment([pt(0.74, 0.60), pt(0.84, 0.70)], stroke);
            painter.line_segment([pt(0.74, 0.80), pt(0.84, 0.70)], stroke);

            painter.line_segment([pt(0.16, 0.70), pt(0.38, 0.70)], stroke);
            painter.line_segment([pt(0.38, 0.70), pt(0.62, 0.30)], stroke);
            painter.line_segment([pt(0.62, 0.30), pt(0.84, 0.30)], stroke);
            painter.line_segment([pt(0.74, 0.20), pt(0.84, 0.30)], stroke);
            painter.line_segment([pt(0.74, 0.40), pt(0.84, 0.30)], stroke);
        }
        Icon::Repeat | Icon::RepeatOne => {
            painter.line_segment([pt(0.20, 0.34), pt(0.80, 0.34)], stroke);
            painter.line_segment([pt(0.70, 0.22), pt(0.82, 0.34)], stroke);
            painter.line_segment([pt(0.70, 0.46), pt(0.82, 0.34)], stroke);
            painter.line_segment([pt(0.20, 0.34), pt(0.20, 0.50)], stroke);

            painter.line_segment([pt(0.80, 0.66), pt(0.20, 0.66)], stroke);
            painter.line_segment([pt(0.30, 0.54), pt(0.18, 0.66)], stroke);
            painter.line_segment([pt(0.30, 0.78), pt(0.18, 0.66)], stroke);
            painter.line_segment([pt(0.80, 0.66), pt(0.80, 0.50)], stroke);

            if icon == Icon::RepeatOne {
                painter.text(
                    c,
                    egui::Align2::CENTER_CENTER,
                    "1",
                    egui::FontId::proportional((s * 0.42).max(8.0)),
                    color,
                );
            }
        }
        Icon::Volume | Icon::VolumeMute => {
            let speaker = vec![
                pt(0.16, 0.40),
                pt(0.32, 0.40),
                pt(0.52, 0.22),
                pt(0.52, 0.78),
                pt(0.32, 0.60),
                pt(0.16, 0.60),
            ];
            painter.add(Shape::convex_polygon(speaker, color, Stroke::NONE));
            if icon == Icon::VolumeMute {
                painter.line_segment([pt(0.64, 0.36), pt(0.86, 0.64)], stroke);
                painter.line_segment([pt(0.86, 0.36), pt(0.64, 0.64)], stroke);
            } else {
                painter.line_segment([pt(0.64, 0.38), pt(0.68, 0.50)], stroke);
                painter.line_segment([pt(0.68, 0.50), pt(0.64, 0.62)], stroke);
                painter.line_segment([pt(0.76, 0.28), pt(0.82, 0.50)], stroke);
                painter.line_segment([pt(0.82, 0.50), pt(0.76, 0.72)], stroke);
            }
        }
        Icon::Bolt => {
            let bolt = vec![
                pt(0.56, 0.12),
                pt(0.24, 0.54),
                pt(0.48, 0.54),
                pt(0.42, 0.88),
                pt(0.76, 0.44),
                pt(0.52, 0.44),
            ];
            painter.add(Shape::closed_line(bolt, stroke));
        }
        Icon::Trash => {
            painter.line_segment([pt(0.20, 0.28), pt(0.80, 0.28)], stroke);
            painter.line_segment([pt(0.38, 0.18), pt(0.62, 0.18)], stroke);
            painter.line_segment([pt(0.28, 0.28), pt(0.32, 0.82)], stroke);
            painter.line_segment([pt(0.72, 0.28), pt(0.68, 0.82)], stroke);
            painter.line_segment([pt(0.32, 0.82), pt(0.68, 0.82)], stroke);
            painter.line_segment([pt(0.44, 0.42), pt(0.44, 0.68)], stroke);
            painter.line_segment([pt(0.56, 0.42), pt(0.56, 0.68)], stroke);
        }
        Icon::Maximize => {
            painter.line_segment([pt(0.56, 0.20), pt(0.80, 0.20)], stroke);
            painter.line_segment([pt(0.80, 0.20), pt(0.80, 0.44)], stroke);
            painter.line_segment([pt(0.54, 0.46), pt(0.80, 0.20)], stroke);
            painter.line_segment([pt(0.44, 0.80), pt(0.20, 0.80)], stroke);
            painter.line_segment([pt(0.20, 0.80), pt(0.20, 0.56)], stroke);
            painter.line_segment([pt(0.46, 0.54), pt(0.20, 0.80)], stroke);
        }
        Icon::Refresh => {
            painter.circle_stroke(c, s * 0.30, stroke);
            painter.line_segment([pt(0.68, 0.18), pt(0.80, 0.32)], stroke);
            painter.line_segment([pt(0.64, 0.36), pt(0.80, 0.32)], stroke);
        }
        Icon::Disc => {
            painter.circle_stroke(c, s * 0.36, stroke);
            painter.circle_stroke(c, s * 0.11, stroke);
        }
        Icon::User => {
            painter.circle_stroke(pt(0.50, 0.32), s * 0.16, stroke);
            let arc = vec![
                pt(0.20, 0.82),
                pt(0.24, 0.68),
                pt(0.36, 0.60),
                pt(0.50, 0.58),
                pt(0.64, 0.60),
                pt(0.76, 0.68),
                pt(0.80, 0.82),
            ];
            painter.add(Shape::line(arc, stroke));
        }
        Icon::Logout => {
            painter.line_segment([pt(0.46, 0.20), pt(0.22, 0.20)], stroke);
            painter.line_segment([pt(0.22, 0.20), pt(0.22, 0.80)], stroke);
            painter.line_segment([pt(0.22, 0.80), pt(0.46, 0.80)], stroke);
            painter.line_segment([pt(0.42, 0.50), pt(0.82, 0.50)], stroke);
            painter.line_segment([pt(0.68, 0.36), pt(0.82, 0.50)], stroke);
            painter.line_segment([pt(0.68, 0.64), pt(0.82, 0.50)], stroke);
        }
        Icon::Close => {
            painter.line_segment([pt(0.26, 0.26), pt(0.74, 0.74)], stroke);
            painter.line_segment([pt(0.74, 0.26), pt(0.26, 0.74)], stroke);
        }
        Icon::WifiOff => {
            painter.line_segment([pt(0.20, 0.20), pt(0.80, 0.80)], stroke);
            painter.circle_filled(pt(0.50, 0.74), s * 0.07, color);
            painter.line_segment([pt(0.30, 0.54), pt(0.50, 0.44)], stroke);
            painter.line_segment([pt(0.58, 0.48), pt(0.72, 0.56)], stroke);
        }
    }
}

/// Official saenz.pe blue/green geometric emblem rendered cleanly in vector.
pub fn paint_saenz_emblem(painter: &Painter, rect: Rect) {
    let s = rect.width().min(rect.height());
    let c = rect.center();
    // Subtle dark glass plate
    painter.rect_filled(rect, CornerRadius::same((s * 0.26) as u8), Color32::from_rgb(13, 20, 38));
    painter.rect_stroke(
        rect,
        CornerRadius::same((s * 0.26) as u8),
        Stroke::new(1.2_f32, Color32::from_rgba_unmultiplied(0, 102, 255, 120)),
        egui::StrokeKind::Inside,
    );
    // Outer ring arc accents
    painter.circle_stroke(c, s * 0.33, Stroke::new(s * 0.075, Color32::from_rgb(0, 102, 255)));
    painter.circle_stroke(c, s * 0.21, Stroke::new(s * 0.05, Color32::from_rgb(0, 255, 102)));
    // Center play triangle
    let tri = vec![
        pos2(c.x - s * 0.07, c.y - s * 0.11),
        pos2(c.x + s * 0.12, c.y),
        pos2(c.x - s * 0.07, c.y + s * 0.11),
    ];
    painter.add(Shape::convex_polygon(tri, Color32::WHITE, Stroke::NONE));
}

/// Animated 3-bar equalizer (Spotify / Apple Music now-playing indicator).
pub fn paint_equalizer(painter: &Painter, rect: Rect, time: f64) {
    let w = (rect.width() * 0.22).max(2.2);
    let gap = (rect.width() - w * 3.0) / 2.0;
    let colors = [
        Color32::from_rgb(0, 102, 255),
        Color32::from_rgb(0, 255, 102),
        Color32::from_rgb(43, 130, 255),
    ];
    let phases = [0.0, 2.1, 4.2];
    let speeds = [6.2, 8.0, 5.4];

    for i in 0..3 {
        let wave = ((time * speeds[i] + phases[i]).sin() * 0.5 + 0.5) as f32;
        let h = rect.height() * (0.28 + 0.72 * wave);
        let x = rect.left() + (i as f32) * (w + gap);
        let bar = Rect::from_min_max(pos2(x, rect.bottom() - h), pos2(x + w, rect.bottom()));
        painter.rect_filled(bar, CornerRadius::same(2), colors[i]);
    }
}
