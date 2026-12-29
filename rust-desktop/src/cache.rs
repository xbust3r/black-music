use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use directories::ProjectDirs;

use crate::models::{OfflineSnapshot, PersistedSession};

#[derive(Debug, Clone)]
pub struct DiskCache {
    #[allow(dead_code)]
    pub root_dir: PathBuf,
    pub audio_dir: PathBuf,
    pub artwork_dir: PathBuf,
    pub session_path: PathBuf,
    pub snapshot_path: PathBuf,
}

impl DiskCache {
    pub fn open() -> Result<Self, String> {
        let root_dir = if let Some(proj) = ProjectDirs::from("pe", "saenz", "Black Music") {
            proj.data_dir().to_path_buf()
        } else {
            std::env::temp_dir().join("black-music-desktop")
        };

        let audio_dir = root_dir.join("cache").join("audio");
        let artwork_dir = root_dir.join("cache").join("artwork");
        fs::create_dir_all(&audio_dir).map_err(|e| format!("No se pudo crear caché de audio: {e}"))?;
        fs::create_dir_all(&artwork_dir).map_err(|e| format!("No se pudo crear caché de portadas: {e}"))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&root_dir, fs::Permissions::from_mode(0o700));
        }

        Ok(Self {
            session_path: root_dir.join("session.json"),
            snapshot_path: root_dir.join("library_snapshot.json"),
            root_dir,
            audio_dir,
            artwork_dir,
        })
    }

    pub fn load_session(&self) -> Option<PersistedSession> {
        let data = fs::read_to_string(&self.session_path).ok()?;
        serde_json::from_str(&data).ok()
    }

    pub fn save_session(&self, session: &PersistedSession) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(session).map_err(|e| e.to_string())?;
        atomic_write_private(&self.session_path, &bytes)
    }

    pub fn clear_session_cookie(&self) {
        if let Some(mut sess) = self.load_session() {
            sess.remember_cookie_name = None;
            sess.remember_cookie_value = None;
            let _ = self.save_session(&sess);
        }
    }

    pub fn load_snapshot(&self) -> Option<OfflineSnapshot> {
        let data = fs::read_to_string(&self.snapshot_path).ok()?;
        serde_json::from_str(&data).ok()
    }

    pub fn save_snapshot(&self, snapshot: &OfflineSnapshot) -> Result<(), String> {
        let bytes = serde_json::to_vec(snapshot).map_err(|e| e.to_string())?;
        atomic_write_private(&self.snapshot_path, &bytes)
    }

    pub fn clear_snapshot(&self) {
        let _ = fs::remove_file(&self.snapshot_path);
    }

    pub fn audio_path_for(&self, track_id: &str, mime_type: &str, file_name: &str) -> PathBuf {
        let safe_id = sanitize_id(track_id);
        let ext = resolve_audio_ext(mime_type, file_name);
        self.audio_dir.join(format!("{safe_id}.{ext}"))
    }

    pub fn find_cached_audio(&self, track_id: &str) -> Option<PathBuf> {
        let safe_id = sanitize_id(track_id);
        for ext in ["mp3", "m4a", "flac", "ogg", "opus", "wav", "aac", "webm", "audio"] {
            let candidate = self.audio_dir.join(format!("{safe_id}.{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        None
    }

    /// Returns cached audio path only if its file size matches expected_size_bytes (when known).
    /// Automatically purges previously truncated partial files (e.g. 2 MiB chunks) so they re-download cleanly.
    pub fn find_valid_cached_audio(&self, track_id: &str, expected_size_bytes: u64) -> Option<PathBuf> {
        let path = self.find_cached_audio(track_id)?;
        if expected_size_bytes > 0 {
            if let Ok(meta) = fs::metadata(&path) {
                if meta.len() < expected_size_bytes {
                    let _ = fs::remove_file(&path);
                    return None;
                }
            }
        }
        Some(path)
    }

    /// Purges any incomplete/truncated cached files against known track metadata sizes.
    pub fn purge_truncated_files(&self, tracks: &[crate::models::Track]) -> usize {
        let mut removed = 0usize;
        for t in tracks {
            if t.size_bytes == 0 {
                continue;
            }
            if let Some(path) = self.find_cached_audio(&t.id) {
                if let Ok(meta) = fs::metadata(&path) {
                    if meta.len() < t.size_bytes && fs::remove_file(&path).is_ok() {
                        removed += 1;
                    }
                }
            }
        }
        removed
    }

    pub fn list_cached_track_ids(&self) -> HashSet<String> {
        let mut ids = HashSet::new();
        if let Ok(entries) = fs::read_dir(&self.audio_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                    if ext == "part" {
                        continue;
                    }
                }
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    ids.insert(stem.to_string());
                }
            }
        }
        ids
    }

    pub fn total_audio_cache_bytes(&self) -> u64 {
        let mut total = 0u64;
        if let Ok(entries) = fs::read_dir(&self.audio_dir) {
            for entry in entries.flatten() {
                if let Ok(meta) = entry.metadata() {
                    if meta.is_file() {
                        total = total.saturating_add(meta.len());
                    }
                }
            }
        }
        total
    }

    pub fn remove_cached_audio(&self, track_id: &str) -> bool {
        if let Some(path) = self.find_cached_audio(track_id) {
            return fs::remove_file(path).is_ok();
        }
        false
    }

    pub fn clear_all_media_cache(&self) {
        if let Ok(entries) = fs::read_dir(&self.audio_dir) {
            for entry in entries.flatten() {
                let _ = fs::remove_file(entry.path());
            }
        }
        if let Ok(entries) = fs::read_dir(&self.artwork_dir) {
            for entry in entries.flatten() {
                let _ = fs::remove_file(entry.path());
            }
        }
    }

    pub fn artwork_path_for(&self, track_id: &str) -> PathBuf {
        self.artwork_dir.join(format!("{}.img", sanitize_id(track_id)))
    }

    pub fn read_cached_artwork(&self, track_id: &str) -> Option<Vec<u8>> {
        let path = self.artwork_path_for(track_id);
        fs::read(path).ok()
    }

    pub fn save_cached_artwork(&self, track_id: &str, bytes: &[u8]) {
        let path = self.artwork_path_for(track_id);
        let _ = atomic_write_private(&path, bytes);
    }
}

fn sanitize_id(id: &str) -> String {
    id.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(128)
        .collect()
}

fn resolve_audio_ext(mime_type: &str, file_name: &str) -> &'static str {
    let m = mime_type.to_ascii_lowercase();
    if m.contains("mpeg") || m.contains("mp3") {
        return "mp3";
    }
    if m.contains("flac") {
        return "flac";
    }
    if m.contains("mp4") || m.contains("m4a") {
        return "m4a";
    }
    if m.contains("aac") {
        return "aac";
    }
    if m.contains("ogg") {
        return "ogg";
    }
    if m.contains("opus") {
        return "opus";
    }
    if m.contains("wav") {
        return "wav";
    }
    if let Some(ext) = Path::new(file_name).extension().and_then(|s| s.to_str()) {
        match ext.to_ascii_lowercase().as_str() {
            "mp3" => return "mp3",
            "flac" => return "flac",
            "m4a" => return "m4a",
            "aac" => return "aac",
            "ogg" => return "ogg",
            "opus" => return "opus",
            "wav" => return "wav",
            _ => {}
        }
    }
    "mp3"
}

pub fn atomic_write_private(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = target.with_extension("tmp");
    fs::write(&tmp, bytes).map_err(|e| format!("Error escribiendo archivo: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Error renombrando archivo: {e}")
    })?;
    Ok(())
}

pub fn format_bytes(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.2} GB", b / GB)
    } else if b >= MB {
        format!("{:.1} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

pub fn format_duration_secs(secs: f32) -> String {
    if !secs.is_finite() || secs < 0.0 {
        return "--:--".to_string();
    }
    let total = secs.floor() as u64;
    let h = total / 3600;
    let m = (total % 3600) / 60;
    let s = total % 60;
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

pub fn format_duration_ms(ms: Option<u64>) -> String {
    match ms {
        Some(v) if v > 0 => format_duration_secs((v as f32) / 1000.0),
        _ => "--:--".to_string(),
    }
}
