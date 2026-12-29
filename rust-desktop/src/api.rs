use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use reqwest::blocking::{Client, Response};
use reqwest::cookie::Jar;
use reqwest::header::{
    HeaderMap, HeaderValue, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ORIGIN, RANGE, SET_COOKIE,
    USER_AGENT,
};
use reqwest::Url;

use crate::cache::DiskCache;
use crate::models::{
    ApiErrorEnvelope, HistoryItem, HistoryResponse, LibraryStats, OwnerStatus, PersistedSession,
    Playlist, PlaylistDetail, PlaylistsResponse, SyncStatus, Track, TracksResponse,
};

#[derive(Clone)]
pub struct ApiClient {
    base_url: String,
    origin: String,
    http: Client,
    jar: Arc<Jar>,
    csrf_token: Arc<Mutex<Option<String>>>,
    remember_cookie: Arc<Mutex<Option<(String, String)>>>,
}

impl ApiClient {
    pub fn new(raw_server_url: &str, persisted_cookie: Option<(String, String)>) -> Result<Self, String> {
        let cleaned = raw_server_url.trim().trim_end_matches('/').to_string();
        let parsed = Url::parse(&cleaned)
            .map_err(|_| "La URL del servidor no es válida (ej. https://tu-dominio.com)".to_string())?;
        if parsed.scheme() != "https" && parsed.scheme() != "http" {
            return Err("La URL debe comenzar con https:// o http://".to_string());
        }

        let origin = format!(
            "{}://{}{}",
            parsed.scheme(),
            parsed.host_str().unwrap_or_default(),
            parsed
                .port()
                .map(|p| format!(":{p}"))
                .unwrap_or_default()
        );

        let jar = Arc::new(Jar::default());
        if let Some((ref name, ref value)) = persisted_cookie {
            let cookie_header = format!("{name}={value}; Path=/");
            jar.add_cookie_str(&cookie_header, &parsed);
        }

        let http = Client::builder()
            .cookie_provider(Arc::clone(&jar))
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(45))
            .build()
            .map_err(|e| format!("Error inicializando cliente HTTP: {e}"))?;

        Ok(Self {
            base_url: cleaned,
            origin,
            http,
            jar,
            csrf_token: Arc::new(Mutex::new(None)),
            remember_cookie: Arc::new(Mutex::new(persisted_cookie)),
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn current_remember_cookie(&self) -> Option<(String, String)> {
        self.remember_cookie.lock().ok().and_then(|g| g.clone())
    }

    fn capture_remember_cookie(&self, resp: &Response) {
        for val in resp.headers().get_all(SET_COOKIE) {
            if let Ok(raw) = val.to_str() {
                let first = raw.split(';').next().unwrap_or("").trim();
                if let Some((name, value)) = first.split_once('=') {
                    if name == "__Host-bm_remember" || name == "bm_remember" {
                        if let Ok(mut guard) = self.remember_cookie.lock() {
                            if value.is_empty() {
                                *guard = None;
                            } else {
                                *guard = Some((name.to_string(), value.to_string()));
                            }
                        }
                    }
                }
            }
        }
    }

    fn default_headers(&self, include_csrf: bool) -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert(
            USER_AGENT,
            HeaderValue::from_static("BlackMusicDesktop/1.0 (macOS; Rust)"),
        );
        if let Ok(origin_val) = HeaderValue::from_str(&self.origin) {
            h.insert(ORIGIN, origin_val);
        }
        if include_csrf {
            if let Ok(guard) = self.csrf_token.lock() {
                if let Some(ref token) = *guard {
                    if let Ok(hv) = HeaderValue::from_str(token) {
                        h.insert("X-CSRF-Token", hv);
                    }
                }
            }
        }
        h
    }

    fn parse_json<T: serde::de::DeserializeOwned>(&self, resp: Response) -> Result<T, String> {
        self.capture_remember_cookie(&resp);
        let status = resp.status();
        let text = resp.text().map_err(|e| format!("Error leyendo respuesta: {e}"))?;
        if !status.is_success() {
            if let Ok(err) = serde_json::from_str::<ApiErrorEnvelope>(&text) {
                return Err(format!("{} ({})", err.error.message, err.error.code));
            }
            return Err(format!("Error HTTP {}", status.as_u16()));
        }
        serde_json::from_str::<T>(&text).map_err(|e| format!("Respuesta JSON inválida: {e}"))
    }

    pub fn owner_status(&self) -> Result<OwnerStatus, String> {
        let url = format!("{}/api/owner/status", self.base_url);
        let resp = self
            .http
            .get(&url)
            .headers(self.default_headers(false))
            .send()
            .map_err(|e| format!("Sin conexión al servidor: {e}"))?;
        let status: OwnerStatus = self.parse_json(resp)?;
        if let Some(ref csrf) = status.csrf_token {
            if let Ok(mut guard) = self.csrf_token.lock() {
                *guard = Some(csrf.clone());
            }
        }
        Ok(status)
    }

    pub fn login(&self, username: &str, password: &str, remember_me: bool) -> Result<OwnerStatus, String> {
        let url = format!("{}/api/owner/login", self.base_url);
        let mut headers = self.default_headers(false);
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));

        let body = serde_json::json!({
            "username": username,
            "password": password,
            "rememberMe": remember_me,
        });

        let resp = self
            .http
            .post(&url)
            .headers(headers)
            .json(&body)
            .send()
            .map_err(|e| format!("No se pudo conectar al servidor: {e}"))?;
        let status: OwnerStatus = self.parse_json(resp)?;
        if let Some(ref csrf) = status.csrf_token {
            if let Ok(mut guard) = self.csrf_token.lock() {
                *guard = Some(csrf.clone());
            }
        }
        Ok(status)
    }

    pub fn logout(&self) -> Result<(), String> {
        let url = format!("{}/api/owner/logout", self.base_url);
        let mut headers = self.default_headers(true);
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let _ = self
            .http
            .post(&url)
            .headers(headers)
            .body("{}")
            .send();
        if let Ok(mut g) = self.remember_cookie.lock() {
            *g = None;
        }
        if let Ok(mut g) = self.csrf_token.lock() {
            *g = None;
        }
        let _ = &self.jar;
        Ok(())
    }

    pub fn fetch_all_tracks(&self) -> Result<Vec<Track>, String> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 1000usize;

        loop {
            let url = format!(
                "{}/api/tracks?limit={limit}&offset={offset}&sort=title&order=asc",
                self.base_url
            );
            let resp = self
                .http
                .get(&url)
                .headers(self.default_headers(false))
                .send()
                .map_err(|e| format!("Error cargando biblioteca: {e}"))?;
            let page: TracksResponse = self.parse_json(resp)?;
            let got = page.tracks.len();
            all.extend(page.tracks);
            if got < limit || all.len() >= page.total {
                break;
            }
            offset += got;
        }
        Ok(all)
    }

    pub fn fetch_playlists(&self) -> Result<Vec<Playlist>, String> {
        let url = format!("{}/api/playlists", self.base_url);
        let resp = self
            .http
            .get(&url)
            .headers(self.default_headers(false))
            .send()
            .map_err(|e| format!("Error cargando playlists: {e}"))?;
        let data: PlaylistsResponse = self.parse_json(resp)?;
        Ok(data.playlists)
    }

    pub fn fetch_playlist_detail(&self, playlist_id: &str) -> Result<PlaylistDetail, String> {
        let url = format!(
            "{}/api/playlists/{}",
            self.base_url,
            urlencoding::encode(playlist_id)
        );
        let resp = self
            .http
            .get(&url)
            .headers(self.default_headers(false))
            .send()
            .map_err(|e| format!("Error cargando playlist: {e}"))?;
        self.parse_json(resp)
    }

    pub fn fetch_history(&self) -> Result<Vec<HistoryItem>, String> {
        let url = format!("{}/api/history?limit=60", self.base_url);
        let resp = self
            .http
            .get(&url)
            .headers(self.default_headers(false))
            .send()
            .map_err(|e| format!("Error cargando historial: {e}"))?;
        let data: HistoryResponse = self.parse_json(resp)?;
        Ok(data.history)
    }

    pub fn fetch_stats(&self) -> Result<LibraryStats, String> {
        let url = format!("{}/api/library/stats", self.base_url);
        let resp = self
            .http
            .get(&url)
            .headers(self.default_headers(false))
            .send()
            .map_err(|e| format!("Error cargando estadísticas: {e}"))?;
        self.parse_json(resp)
    }

    pub fn toggle_favorite(&self, track_id: &str) -> Result<Track, String> {
        let url = format!(
            "{}/api/tracks/{}/favorite",
            self.base_url,
            urlencoding::encode(track_id)
        );
        let mut headers = self.default_headers(true);
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let resp = self
            .http
            .post(&url)
            .headers(headers)
            .body("{}")
            .send()
            .map_err(|e| format!("Error actualizando favorito: {e}"))?;
        self.parse_json(resp)
    }

    pub fn record_play(&self, track_id: &str, duration_ms: Option<u64>) {
        let url = format!(
            "{}/api/tracks/{}/play",
            self.base_url,
            urlencoding::encode(track_id)
        );
        let mut headers = self.default_headers(true);
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let body = match duration_ms {
            Some(ms) if ms > 0 => serde_json::json!({ "durationMs": ms }),
            _ => serde_json::json!({}),
        };
        let _ = self.http.post(&url).headers(headers).json(&body).send();
    }

    pub fn trigger_sync(&self) -> Result<SyncStatus, String> {
        let url = format!("{}/api/drive/sync", self.base_url);
        let mut headers = self.default_headers(true);
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let resp = self
            .http
            .post(&url)
            .headers(headers)
            .timeout(Duration::from_secs(180))
            .body("{}")
            .send()
            .map_err(|e| format!("Error iniciando sincronización: {e}"))?;
        self.parse_json(resp)
    }

    pub fn download_track_to_cache<F>(
        &self,
        track: &Track,
        cache: &DiskCache,
        mut on_progress: F,
    ) -> Result<PathBuf, String>
    where
        F: FnMut(f32),
    {
        if let Some(existing) = cache.find_valid_cached_audio(&track.id, track.size_bytes) {
            on_progress(1.0);
            return Ok(existing);
        }

        let target = cache.audio_path_for(&track.id, &track.mime_type, &track.name);
        let part = target.with_extension("part");
        let _ = fs::remove_file(&part);

        let stream_path = if track.stream_url.starts_with('/') {
            track.stream_url.clone()
        } else {
            format!("/api/stream/{}", urlencoding::encode(&track.id))
        };
        let url = format!("{}{}", self.base_url, stream_path);

        let mut file = File::create(&part).map_err(|e| format!("Error creando archivo caché: {e}"))?;
        let mut buf = [0u8; 64 * 1024];
        let mut offset: u64 = 0;
        let mut total_expected: Option<u64> = if track.size_bytes > 0 {
            Some(track.size_bytes)
        } else {
            None
        };

        // Backend caps each /api/stream/:id response to 2 MiB (HTTP 206 Partial Content).
        // Loop Range requests until the entire audio file is downloaded and byte-verified.
        const MAX_CHUNKS: usize = 256; // up to 512 MiB lossless FLAC
        for _chunk_idx in 0..MAX_CHUNKS {
            let mut attempt = 0;
            let chunk_outcome = loop {
                attempt += 1;
                let mut headers = self.default_headers(false);
                if let Ok(hv) = HeaderValue::from_str(&format!("bytes={offset}-")) {
                    headers.insert(RANGE, hv);
                }

                let resp_res = self
                    .http
                    .get(&url)
                    .headers(headers)
                    .timeout(Duration::from_secs(90))
                    .send();

                match resp_res {
                    Ok(resp) => break Ok(resp),
                    Err(e) if attempt < 3 => {
                        std::thread::sleep(Duration::from_millis(350 * attempt as u64));
                        let _ = e;
                    }
                    Err(e) => break Err(format!("Error descargando audio: {e}")),
                }
            };

            let mut resp = match chunk_outcome {
                Ok(r) => r,
                Err(err) => {
                    let _ = fs::remove_file(&part);
                    return Err(err);
                }
            };

            self.capture_remember_cookie(&resp);
            let status = resp.status();

            if status == reqwest::StatusCode::OK {
                // Full file returned in one 200 OK response
                let expected_len = resp
                    .headers()
                    .get(CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse::<u64>().ok())
                    .or(total_expected);

                let mut written = 0u64;
                loop {
                    let n = resp.read(&mut buf).map_err(|e| {
                        let _ = fs::remove_file(&part);
                        format!("Descarga interrumpida: {e}")
                    })?;
                    if n == 0 {
                        break;
                    }
                    file.write_all(&buf[..n]).map_err(|e| {
                        let _ = fs::remove_file(&part);
                        format!("Error guardando audio en disco: {e}")
                    })?;
                    written += n as u64;
                    if let Some(tot) = expected_len {
                        if tot > 0 {
                            on_progress((written as f32 / tot as f32).clamp(0.0, 1.0));
                        }
                    }
                }

                if let Some(exp) = expected_len {
                    if written < exp {
                        let _ = fs::remove_file(&part);
                        return Err(format!(
                            "Descarga incompleta ({written} de {exp} bytes). Intenta nuevamente."
                        ));
                    }
                }
                offset = written;
                total_expected = Some(written);
                break;
            }

            if status == reqwest::StatusCode::PARTIAL_CONTENT {
                let cr_header = resp
                    .headers()
                    .get(CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");

                let Some((range_start, range_end, range_total)) = parse_content_range(cr_header)
                else {
                    let _ = fs::remove_file(&part);
                    return Err("Respuesta 206 sin encabezado Content-Range válido.".to_string());
                };

                if range_start != offset || range_end < range_start || range_total == 0 {
                    let _ = fs::remove_file(&part);
                    return Err("Rango de bytes inconsistente recibido del servidor.".to_string());
                }

                total_expected = Some(range_total);
                let expected_chunk_len = range_end - range_start + 1;
                let mut chunk_read = 0u64;

                loop {
                    let n = resp.read(&mut buf).map_err(|e| {
                        let _ = fs::remove_file(&part);
                        format!("Descarga interrumpida en bloque: {e}")
                    })?;
                    if n == 0 {
                        break;
                    }
                    file.write_all(&buf[..n]).map_err(|e| {
                        let _ = fs::remove_file(&part);
                        format!("Error guardando audio en disco: {e}")
                    })?;
                    chunk_read += n as u64;
                    on_progress(((offset + chunk_read) as f32 / range_total as f32).clamp(0.0, 1.0));
                }

                if chunk_read != expected_chunk_len {
                    let _ = fs::remove_file(&part);
                    return Err(format!(
                        "Bloque incompleto ({chunk_read} de {expected_chunk_len} bytes). Reintenta."
                    ));
                }

                offset = range_end + 1;
                if offset >= range_total {
                    break;
                }
                continue;
            }

            let _ = fs::remove_file(&part);
            return Err(format!(
                "No se pudo transmitir audio (HTTP {})",
                status.as_u16()
            ));
        }

        if let Some(exp) = total_expected {
            if offset < exp || offset == 0 {
                let _ = fs::remove_file(&part);
                return Err("La descarga no se completó por completo.".to_string());
            }
        }

        file.flush().map_err(|e| e.to_string())?;
        drop(file);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&part, fs::Permissions::from_mode(0o600));
        }

        fs::rename(&part, &target).map_err(|e| {
            let _ = fs::remove_file(&part);
            format!("Error finalizando caché de audio: {e}")
        })?;
        on_progress(1.0);
        Ok(target)
    }

    pub fn fetch_artwork_bytes(&self, track: &Track, cache: &DiskCache) -> Option<Vec<u8>> {
        if let Some(cached) = cache.read_cached_artwork(&track.id) {
            return Some(cached);
        }

        let art_path = match track.artwork_url.as_deref() {
            Some(u) if u.starts_with('/') => u.to_string(),
            _ => format!("/api/tracks/{}/artwork", urlencoding::encode(&track.id)),
        };
        let url = format!("{}{}", self.base_url, art_path);
        let resp = self
            .http
            .get(&url)
            .headers(self.default_headers(false))
            .timeout(Duration::from_secs(15))
            .send()
            .ok()?;

        if !resp.status().is_success() {
            return None;
        }
        let bytes = resp.bytes().ok()?.to_vec();
        if bytes.is_empty() {
            return None;
        }
        cache.save_cached_artwork(&track.id, &bytes);
        Some(bytes)
    }

    pub fn build_persisted_session(&self, username: &str) -> PersistedSession {
        let cookie = self.current_remember_cookie();
        PersistedSession {
            server_url: self.base_url.clone(),
            username: username.to_string(),
            remember_cookie_name: cookie.as_ref().map(|(k, _)| k.clone()),
            remember_cookie_value: cookie.as_ref().map(|(_, v)| v.clone()),
        }
    }
}

/// Parses HTTP `Content-Range: bytes <start>-<end>/<total>`.
fn parse_content_range(header: &str) -> Option<(u64, u64, u64)> {
    let rest = header.trim().strip_prefix("bytes ")?;
    let (range_part, total_part) = rest.split_once('/')?;
    let (start_s, end_s) = range_part.split_once('-')?;
    let start = start_s.trim().parse::<u64>().ok()?;
    let end = end_s.trim().parse::<u64>().ok()?;
    let total = total_part.trim().parse::<u64>().ok()?;
    Some((start, end, total))
}

#[cfg(test)]
mod tests {
    use super::parse_content_range;

    #[test]
    fn parses_valid_content_range_headers() {
        assert_eq!(
            parse_content_range("bytes 0-2097151/8450000"),
            Some((0, 2097151, 8450000))
        );
        assert_eq!(
            parse_content_range("bytes 2097152-4194303/8450000"),
            Some((2097152, 4194303, 8450000))
        );
        assert_eq!(parse_content_range("bytes 0-100/*"), None);
    }
}
