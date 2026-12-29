use std::cmp::Ordering;

use crate::models::Track;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TrackPosition {
    pub disc_number: Option<u32>,
    pub track_number: Option<u32>,
}

/// Accent- and case-insensitive normalization for fast Spanish/Latin search
/// (e.g. "arbol" matches "Árbol", "cancion" matches "Canción").
pub fn normalize_search(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        for lower in ch.to_lowercase() {
            let mapped = match lower {
                'á' | 'à' | 'ä' | 'â' | 'ã' => 'a',
                'é' | 'è' | 'ë' | 'ê' => 'e',
                'í' | 'ì' | 'ï' | 'î' => 'i',
                'ó' | 'ò' | 'ö' | 'ô' | 'õ' => 'o',
                'ú' | 'ù' | 'ü' | 'û' => 'u',
                'ñ' => 'n',
                'ç' => 'c',
                other => other,
            };
            out.push(mapped);
        }
    }
    out
}

pub fn extract_track_position(file_name: &str, folder_path: &str) -> TrackPosition {
    let trimmed = file_name.trim();
    let base = match trimmed.rfind('.') {
        Some(idx) if idx > 0 => trimmed[..idx].trim(),
        _ => trimmed,
    };

    let mut disc_number = extract_disc_from_folder(folder_path);
    if base.is_empty() {
        return TrackPosition {
            disc_number,
            track_number: None,
        };
    }

    // 1. "1-03 - Title" or "2.05 Title"
    if let Some((d, t)) = parse_disc_dash_track(base) {
        return TrackPosition {
            disc_number: Some(d),
            track_number: Some(t),
        };
    }

    // 2. Leading "Pista 1" / "Track 02" / "#03" / "No. 4"
    if let Some(t) = parse_labeled_prefix(base) {
        return TrackPosition {
            disc_number,
            track_number: Some(t),
        };
    }

    // 3. Leading "(01) Title" or "[02] Title"
    if let Some(t) = parse_bracket_prefix(base) {
        return TrackPosition {
            disc_number,
            track_number: Some(t),
        };
    }

    // 4. Leading "01 - Title", "01. Title", "1) Title", "01_Title", "01 Title"
    if let Some(t) = parse_numeric_prefix(base) {
        return TrackPosition {
            disc_number,
            track_number: Some(t),
        };
    }

    // 5. Middle dash-separated number: "Artist - 02 - Title"
    if let Some(t) = parse_middle_dash_number(base) {
        return TrackPosition {
            disc_number,
            track_number: Some(t),
        };
    }

    // 6. Purely numeric filename: "01"
    if base.len() <= 3 && base.chars().all(|c| c.is_ascii_digit()) {
        if let Ok(n) = base.parse::<u32>() {
            return TrackPosition {
                disc_number,
                track_number: Some(n),
            };
        }
    }

    // Check disc mention in filename if not in folder
    if disc_number.is_none() {
        disc_number = extract_disc_from_folder(base);
    }

    TrackPosition {
        disc_number,
        track_number: None,
    }
}

fn extract_disc_from_folder(path: &str) -> Option<u32> {
    let lower = path.to_ascii_lowercase();
    for marker in ["disco", "disc", "cd"] {
        let mut search_start = 0;
        while let Some(pos) = lower[search_start..].find(marker) {
            let abs = search_start + pos;
            let before_ok = abs == 0
                || !lower.as_bytes()[abs - 1].is_ascii_alphanumeric();
            let after = &lower[abs + marker.len()..];
            let trimmed = after.trim_start_matches(|c: char| c == ' ' || c == '-' || c == '_' || c == '.');
            let digits: String = trimmed.chars().take_while(|c| c.is_ascii_digit()).collect();
            if before_ok && !digits.is_empty() && digits.len() <= 2 {
                if let Ok(n) = digits.parse::<u32>() {
                    if (1..=20).contains(&n) {
                        return Some(n);
                    }
                }
            }
            search_start = abs + marker.len();
        }
    }
    None
}

fn parse_disc_dash_track(base: &str) -> Option<(u32, u32)> {
    let bytes = base.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 || i > 2 || i >= bytes.len() {
        return None;
    }
    let sep = bytes[i];
    if sep != b'-' && sep != b'.' {
        return None;
    }
    let disc: u32 = base[..i].parse().ok()?;
    if !(1..=20).contains(&disc) {
        return None;
    }
    let start_t = i + 1;
    let mut j = start_t;
    while j < bytes.len() && bytes[j].is_ascii_digit() {
        j += 1;
    }
    if j == start_t || j - start_t > 3 {
        return None;
    }
    let track: u32 = base[start_t..j].parse().ok()?;
    if j == bytes.len() || matches!(bytes[j], b' ' | b'-' | b'.' | b'_' | b')') {
        return Some((disc, track));
    }
    None
}

fn parse_labeled_prefix(base: &str) -> Option<u32> {
    let lower = base.to_ascii_lowercase();
    for prefix in ["track", "pista", "no.", "no", "#"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            let trimmed = rest.trim_start_matches(|c: char| c == ' ' || c == '.' || c == ':' || c == '-');
            let digits: String = trimmed.chars().take_while(|c| c.is_ascii_digit()).collect();
            if !digits.is_empty() && digits.len() <= 3 {
                if let Ok(n) = digits.parse::<u32>() {
                    return Some(n);
                }
            }
        }
    }
    None
}

fn parse_bracket_prefix(base: &str) -> Option<u32> {
    let (open, close) = if base.starts_with('(') {
        ('(', ')')
    } else if base.starts_with('[') {
        ('[', ']')
    } else {
        return None;
    };
    let rest = base.strip_prefix(open)?.trim_start();
    let end = rest.find(close)?;
    let inside = rest[..end].trim();
    if !inside.is_empty() && inside.len() <= 3 && inside.chars().all(|c| c.is_ascii_digit()) {
        return inside.parse::<u32>().ok();
    }
    None
}

fn parse_numeric_prefix(base: &str) -> Option<u32> {
    let bytes = base.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 || i > 3 || i >= bytes.len() {
        return None;
    }
    let num: u32 = base[..i].parse().ok()?;
    let rest = &base[i..];
    let after_spaces = rest.trim_start_matches(' ');
    if after_spaces.starts_with('-')
        || after_spaces.starts_with('.')
        || after_spaces.starts_with('_')
        || after_spaces.starts_with(')')
    {
        return Some(num);
    }
    // Space-separated prefix: limit to 1-2 digits so "100 Años" / "1984" don't false-positive
    if i <= 2 && rest.starts_with(' ') && !after_spaces.is_empty() {
        return Some(num);
    }
    None
}

fn parse_middle_dash_number(base: &str) -> Option<u32> {
    let parts: Vec<&str> = base.split(" - ").collect();
    if parts.len() < 3 {
        return None;
    }
    for part in &parts[1..parts.len() - 1] {
        let p = part.trim();
        if !p.is_empty() && p.len() <= 3 && p.chars().all(|c| c.is_ascii_digit()) {
            if let Ok(n) = p.parse::<u32>() {
                return Some(n);
            }
        }
    }
    None
}

pub fn get_track_position(track: &Track) -> TrackPosition {
    if track.track_number.is_some() && track.disc_number.is_some() {
        return TrackPosition {
            disc_number: track.disc_number,
            track_number: track.track_number,
        };
    }
    let derived = extract_track_position(
        if track.name.is_empty() { &track.title } else { &track.name },
        &track.folder_path,
    );
    TrackPosition {
        disc_number: track.disc_number.or(derived.disc_number),
        track_number: track.track_number.or(derived.track_number),
    }
}

pub fn compare_album_tracks(a: &Track, b: &Track) -> Ordering {
    let pa = get_track_position(a);
    let pb = get_track_position(b);

    let da = pa.disc_number.unwrap_or(1);
    let db = pb.disc_number.unwrap_or(1);
    if da != db {
        return da.cmp(&db);
    }

    match (pa.track_number, pb.track_number) {
        (Some(na), Some(nb)) if na != nb => return na.cmp(&nb),
        (Some(_), None) => return Ordering::Less,
        (None, Some(_)) => return Ordering::Greater,
        _ => {}
    }

    let name_cmp = normalize_search(&a.name).cmp(&normalize_search(&b.name));
    if name_cmp != Ordering::Equal {
        return name_cmp;
    }
    normalize_search(&a.title).cmp(&normalize_search(&b.title))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_common_track_patterns() {
        assert_eq!(extract_track_position("01 - Fantasma.mp3", "").track_number, Some(1));
        assert_eq!(extract_track_position("02. Pequeños Sueños.flac", "").track_number, Some(2));
        assert_eq!(extract_track_position("Pista 10 - Final.mp3", "Arbol/CD 2"), TrackPosition { disc_number: Some(2), track_number: Some(10) });
        assert_eq!(extract_track_position("2-05 - Intro.mp3", ""), TrackPosition { disc_number: Some(2), track_number: Some(5) });
        assert_eq!(extract_track_position("Arbol - 03 - Cancion.mp3", "").track_number, Some(3));
        assert_eq!(extract_track_position("1984.mp3", "").track_number, None);
        assert_eq!(extract_track_position("100 Anos.mp3", "").track_number, None);
    }

    #[test]
    fn spanish_accent_normalization() {
        assert_eq!(normalize_search("Árbol - Canción"), "arbol - cancion");
    }
}
