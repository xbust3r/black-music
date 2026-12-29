use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use egui::{
    Align, Button, Color32, ColorImage, Context, CornerRadius, Frame, Layout, Margin,
    RichText, ScrollArea, Sense, Stroke, TextureHandle, TextureOptions, Vec2,
};
use rand::seq::SliceRandom;

use crate::api::ApiClient;
use crate::audio::AudioEngine;
use crate::cache::{format_bytes, format_duration_ms, format_duration_secs, DiskCache};
use crate::models::{
    HistoryItem, LibraryStats, OfflineSnapshot, Playlist, PlaylistDetail, RepeatMode, SyncStatus,
    Track,
};
use crate::theme::{
    self, ACCENT_BLUE, ACCENT_BLUE_BRIGHT, ACCENT_BLUE_LIGHT, ACCENT_GREEN, AMBER, BG_CARD,
    BG_DEEP, BG_HOVER, BG_SIDEBAR, BORDER_SUBTLE, DANGER, TEXT_DIM, TEXT_MAIN, TEXT_MUTED,
};
use crate::track_order::{compare_album_tracks, get_track_position, normalize_search};

#[derive(Debug, Clone, PartialEq, Eq)]
enum Route {
    Home,
    LibraryAll,
    LibraryArtists,
    ArtistDetail(String),
    AlbumDetail { album: String, artist: Option<String>, from_artist: bool },
    LibraryAlbums,
    Favorites,
    DownloadsTracks,
    DownloadsArtists,
    DownloadsArtistDetail(String),
    DownloadsAlbums,
    DownloadsAlbumDetail(String),
    Recent,
    Playlist(String),
    Settings,
}

enum BgEvent {
    SessionRestored {
        api: ApiClient,
        username: String,
    },
    SessionNeedsLogin {
        message: Option<String>,
        can_offline: bool,
    },
    LoginSucceeded {
        api: ApiClient,
        username: String,
    },
    LoginFailed(String),
    LibraryLoaded {
        tracks: Vec<Track>,
        playlists: Vec<Playlist>,
        history: Vec<HistoryItem>,
        stats: LibraryStats,
    },
    LibraryError(String),
    PlaylistDetailLoaded(PlaylistDetail),
    FavoriteUpdated(Track),
    SyncFinished(Result<SyncStatus, String>),
    TrackDownloadProgress {
        track_id: String,
        progress: f32,
    },
    TrackReadyToPlay {
        track_id: String,
        path: PathBuf,
        request_id: u64,
    },
    TrackCached {
        track_id: String,
    },
    TrackDownloadError {
        track_id: String,
        error: String,
    },
    ArtworkLoaded {
        track_id: String,
        image: ColorImage,
    },
    ArtworkMissing {
        track_id: String,
    },
}

#[derive(Clone)]
struct Toast {
    text: String,
    is_error: bool,
    is_success: bool,
}

pub struct BlackMusicApp {
    cache: DiskCache,
    audio: AudioEngine,
    api: Option<ApiClient>,
    bg_tx: Sender<BgEvent>,
    bg_rx: Receiver<BgEvent>,

    // Auth / connection state
    booting: bool,
    authenticated: bool,
    offline_mode: bool,
    server_url_input: String,
    username_input: String,
    password_input: String,
    remember_me_input: bool,
    logged_in_user: String,
    auth_busy: bool,
    auth_error: Option<String>,
    has_offline_snapshot: bool,

    // Navigation & search
    route: Route,
    nav_history: Vec<Route>,
    search_query: String,
    now_playing_open: bool,

    // Library data
    tracks: Vec<Track>,
    playlists: Vec<Playlist>,
    playlist_details: HashMap<String, PlaylistDetail>,
    history: Vec<HistoryItem>,
    stats: LibraryStats,
    loading_library: bool,
    syncing_drive: bool,

    // Disk cache state
    cached_ids: HashSet<String>,
    cache_bytes: u64,
    downloading_progress: HashMap<String, f32>,

    // Artwork textures
    artwork_textures: HashMap<String, TextureHandle>,
    artwork_pending: HashSet<String>,
    artwork_missing: HashSet<String>,

    // Player queue state
    queue: Vec<Track>,
    current_index: Option<usize>,
    play_request_seq: u64,
    shuffle: bool,
    repeat: RepeatMode,
    volume: f32,
    last_finished_counter: u64,
    loading_track_id: Option<String>,
    scrubbing_secs: Option<f32>,

    toast: Option<Toast>,
}

impl BlackMusicApp {
    pub fn new(cc: &eframe::CreationContext<'_>) -> Self {
        theme::apply_saenz_theme(&cc.egui_ctx);

        let cache = DiskCache::open().expect("Failed to initialize Black Music disk cache");
        let audio = AudioEngine::spawn();
        let (bg_tx, bg_rx) = mpsc::channel();

        let persisted = cache.load_session();
        let snapshot = cache.load_snapshot();
        let cached_ids = cache.list_cached_track_ids();
        let cache_bytes = cache.total_audio_cache_bytes();

        let server_url_input = persisted
            .as_ref()
            .map(|s| s.server_url.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "https://".to_string());
        let username_input = persisted
            .as_ref()
            .map(|s| s.username.clone())
            .unwrap_or_default();

        let mut app = Self {
            cache: cache.clone(),
            audio,
            api: None,
            bg_tx: bg_tx.clone(),
            bg_rx,
            booting: false,
            authenticated: false,
            offline_mode: false,
            server_url_input,
            username_input,
            password_input: String::new(),
            remember_me_input: true,
            logged_in_user: String::new(),
            auth_busy: false,
            auth_error: None,
            has_offline_snapshot: snapshot.is_some(),
            route: Route::Home,
            nav_history: Vec::new(),
            search_query: String::new(),
            now_playing_open: false,
            tracks: Vec::new(),
            playlists: Vec::new(),
            playlist_details: HashMap::new(),
            history: Vec::new(),
            stats: LibraryStats::default(),
            loading_library: false,
            syncing_drive: false,
            cached_ids,
            cache_bytes,
            downloading_progress: HashMap::new(),
            artwork_textures: HashMap::new(),
            artwork_pending: HashSet::new(),
            artwork_missing: HashSet::new(),
            queue: Vec::new(),
            current_index: None,
            play_request_seq: 0,
            shuffle: false,
            repeat: RepeatMode::Off,
            volume: 0.85,
            last_finished_counter: 0,
            loading_track_id: None,
            scrubbing_secs: None,
            toast: None,
        };

        // Attempt automatic 30-day Remember-Me session restore on startup
        if let Some(sess) = persisted {
            if let (Some(cname), Some(cval)) =
                (sess.remember_cookie_name.clone(), sess.remember_cookie_value.clone())
            {
                if !sess.server_url.is_empty() && !cval.is_empty() {
                    app.booting = true;
                    let tx = bg_tx;
                    let cache_bg = cache;
                    let has_snap = app.has_offline_snapshot;
                    let ctx = cc.egui_ctx.clone();
                    thread::spawn(move || {
                        match ApiClient::new(&sess.server_url, Some((cname, cval))) {
                            Ok(client) => match client.owner_status() {
                                Ok(st) if st.authenticated => {
                                    let uname = st.username.unwrap_or_else(|| sess.username.clone());
                                    let updated = client.build_persisted_session(&uname);
                                    let _ = cache_bg.save_session(&updated);
                                    let _ = tx.send(BgEvent::SessionRestored {
                                        api: client,
                                        username: uname,
                                    });
                                }
                                Ok(_) => {
                                    cache_bg.clear_session_cookie();
                                    let _ = tx.send(BgEvent::SessionNeedsLogin {
                                        message: Some("Tu sesión expiró. Inicia sesión nuevamente.".to_string()),
                                        can_offline: false,
                                    });
                                }
                                Err(err) => {
                                    let _ = tx.send(BgEvent::SessionNeedsLogin {
                                        message: Some(err),
                                        can_offline: has_snap,
                                    });
                                }
                            },
                            Err(err) => {
                                let _ = tx.send(BgEvent::SessionNeedsLogin {
                                    message: Some(err),
                                    can_offline: has_snap,
                                });
                            }
                        }
                        ctx.request_repaint();
                    });
                }
            }
        }

        app
    }

    fn set_toast(&mut self, text: impl Into<String>, is_error: bool, is_success: bool) {
        self.toast = Some(Toast {
            text: text.into(),
            is_error,
            is_success,
        });
    }

    fn refresh_cache_index(&mut self) {
        self.cached_ids = self.cache.list_cached_track_ids();
        self.cache_bytes = self.cache.total_audio_cache_bytes();
    }

    fn navigate(&mut self, next: Route) {
        if self.route != next {
            self.nav_history.push(self.route.clone());
            if self.nav_history.len() > 40 {
                self.nav_history.remove(0);
            }
            self.route = next.clone();
        }
        if let Route::Playlist(ref pl_id) = next {
            self.ensure_playlist_detail(pl_id.clone());
        }
    }

    fn go_back(&mut self) {
        if let Some(prev) = self.nav_history.pop() {
            self.route = prev;
        } else {
            self.route = Route::Home;
        }
    }

    fn start_login(&mut self, ctx: &Context) {
        if self.auth_busy {
            return;
        }
        let url = self.server_url_input.trim().to_string();
        let user = self.username_input.trim().to_string();
        let pass = self.password_input.clone();
        let remember = self.remember_me_input;

        if url.is_empty() || url == "https://" {
            self.auth_error = Some("Ingresa la URL de tu servidor Black Music.".to_string());
            return;
        }
        if user.is_empty() || pass.is_empty() {
            self.auth_error = Some("Ingresa tu usuario y contraseña.".to_string());
            return;
        }

        self.auth_busy = true;
        self.auth_error = None;
        let tx = self.bg_tx.clone();
        let cache = self.cache.clone();
        let ctx = ctx.clone();

        thread::spawn(move || {
            match ApiClient::new(&url, None) {
                Ok(client) => match client.login(&user, &pass, remember) {
                    Ok(status) if status.authenticated => {
                        let uname = status.username.unwrap_or(user);
                        let mut sess = client.build_persisted_session(&uname);
                        if !remember {
                            sess.remember_cookie_name = None;
                            sess.remember_cookie_value = None;
                        }
                        let _ = cache.save_session(&sess);
                        let _ = tx.send(BgEvent::LoginSucceeded {
                            api: client,
                            username: uname,
                        });
                    }
                    Ok(_) => {
                        let _ = tx.send(BgEvent::LoginFailed(
                            "No se pudo establecer la sesión.".to_string(),
                        ));
                    }
                    Err(e) => {
                        let _ = tx.send(BgEvent::LoginFailed(e));
                    }
                },
                Err(e) => {
                    let _ = tx.send(BgEvent::LoginFailed(e));
                }
            }
            ctx.request_repaint();
        });
    }

    fn enter_offline_mode(&mut self) {
        if let Some(snap) = self.cache.load_snapshot() {
            self.tracks = snap.tracks;
            self.playlists = snap.playlists;
            self.history = snap.history;
            self.stats = snap.stats;
            self.logged_in_user = snap.username;
            self.authenticated = true;
            self.offline_mode = true;
            self.booting = false;
            self.auth_error = None;
            self.refresh_cache_index();
            self.route = Route::DownloadsTracks;
            self.set_toast("Modo sin conexión activo · Reproduciendo desde caché local.", false, true);
        }
    }

    fn logout(&mut self) {
        self.audio.stop();
        if let Some(api) = self.api.take() {
            thread::spawn(move || {
                let _ = api.logout();
            });
        }
        self.cache.clear_session_cookie();
        self.cache.clear_snapshot();
        self.authenticated = false;
        self.offline_mode = false;
        self.has_offline_snapshot = false;
        self.tracks.clear();
        self.playlists.clear();
        self.playlist_details.clear();
        self.history.clear();
        self.queue.clear();
        self.current_index = None;
        self.now_playing_open = false;
        self.password_input.clear();
        self.route = Route::Home;
        self.nav_history.clear();
    }

    fn trigger_library_refresh(&mut self, ctx: &Context) {
        let Some(api) = self.api.clone() else {
            return;
        };
        if self.loading_library {
            return;
        }
        self.loading_library = true;
        let tx = self.bg_tx.clone();
        let ctx = ctx.clone();

        thread::spawn(move || {
            let res = (|| -> Result<_, String> {
                let tracks = api.fetch_all_tracks()?;
                let playlists = api.fetch_playlists().unwrap_or_default();
                let history = api.fetch_history().unwrap_or_default();
                let stats = api.fetch_stats().unwrap_or_default();
                Ok((tracks, playlists, history, stats))
            })();
            match res {
                Ok((tracks, playlists, history, stats)) => {
                    let _ = tx.send(BgEvent::LibraryLoaded {
                        tracks,
                        playlists,
                        history,
                        stats,
                    });
                }
                Err(e) => {
                    let _ = tx.send(BgEvent::LibraryError(e));
                }
            }
            ctx.request_repaint();
        });
    }

    fn ensure_playlist_detail(&mut self, playlist_id: String) {
        let Some(api) = self.api.clone() else {
            return;
        };
        let tx = self.bg_tx.clone();
        thread::spawn(move || {
            if let Ok(detail) = api.fetch_playlist_detail(&playlist_id) {
                let _ = tx.send(BgEvent::PlaylistDetailLoaded(detail));
            }
        });
    }

    fn start_drive_sync(&mut self, ctx: &Context) {
        let Some(api) = self.api.clone() else {
            return;
        };
        if self.syncing_drive {
            return;
        }
        self.syncing_drive = true;
        self.set_toast("Sincronizando Google Drive en segundo plano...", false, false);
        let tx = self.bg_tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            let res = api.trigger_sync();
            let _ = tx.send(BgEvent::SyncFinished(res));
            ctx.request_repaint();
        });
    }

    fn toggle_favorite(&mut self, track_id: String, ctx: &Context) {
        let Some(api) = self.api.clone() else {
            self.set_toast("Conéctate para modificar favoritos.", true, false);
            return;
        };
        let tx = self.bg_tx.clone();
        let ctx = ctx.clone();
        thread::spawn(move || {
            if let Ok(updated) = api.toggle_favorite(&track_id) {
                let _ = tx.send(BgEvent::FavoriteUpdated(updated));
                ctx.request_repaint();
            }
        });
    }

    fn play_list(&mut self, mut list: Vec<Track>, start_index: usize, shuffle: bool, ctx: &Context) {
        if list.is_empty() {
            return;
        }
        if shuffle {
            let mut rng = rand::thread_rng();
            list.shuffle(&mut rng);
            self.shuffle = true;
            self.queue = list;
            self.play_queue_index(0, true, ctx);
        } else {
            self.shuffle = false;
            self.queue = list;
            let idx = start_index.min(self.queue.len().saturating_sub(1));
            self.play_queue_index(idx, true, ctx);
        }
    }

    fn play_track_in_list(&mut self, track: &Track, list: &[Track], ctx: &Context) {
        let idx = list.iter().position(|t| t.id == track.id).unwrap_or(0);
        self.queue = list.to_vec();
        self.play_queue_index(idx, true, ctx);
    }

    fn play_queue_index(&mut self, idx: usize, open_now_playing: bool, ctx: &Context) {
        let Some(track) = self.queue.get(idx).cloned() else {
            return;
        };
        self.current_index = Some(idx);
        if open_now_playing {
            self.now_playing_open = true;
        }
        self.request_artwork(&track, ctx);

        let fallback_secs = track.duration_ms.map(|ms| ms as f32 / 1000.0).unwrap_or(0.0);
        self.play_request_seq = self.play_request_seq.wrapping_add(1);
        let req_id = self.play_request_seq;

        // Fast path: already cached on disk (0 KB network!)
        if let Some(local_path) = self.cache.find_cached_audio(&track.id) {
            self.loading_track_id = None;
            self.audio.play_file(local_path, fallback_secs);
            if let Some(api) = self.api.clone() {
                let tid = track.id.clone();
                let dur = track.duration_ms;
                thread::spawn(move || api.record_play(&tid, dur));
            }
            return;
        }

        if self.offline_mode {
            self.set_toast(
                format!("«{}» no está descargada en caché local.", track.title),
                true,
                false,
            );
            return;
        }

        let Some(api) = self.api.clone() else {
            return;
        };

        self.loading_track_id = Some(track.id.clone());
        self.downloading_progress.insert(track.id.clone(), 0.01);
        let tx = self.bg_tx.clone();
        let cache = self.cache.clone();
        let ctx = ctx.clone();

        thread::spawn(move || {
            let tid = track.id.clone();
            let res = api.download_track_to_cache(&track, &cache, |pct| {
                let _ = tx.send(BgEvent::TrackDownloadProgress {
                    track_id: tid.clone(),
                    progress: pct,
                });
                ctx.request_repaint();
            });
            match res {
                Ok(path) => {
                    api.record_play(&track.id, track.duration_ms);
                    let _ = tx.send(BgEvent::TrackReadyToPlay {
                        track_id: track.id,
                        path,
                        request_id: req_id,
                    });
                }
                Err(error) => {
                    let _ = tx.send(BgEvent::TrackDownloadError {
                        track_id: track.id,
                        error,
                    });
                }
            }
            ctx.request_repaint();
        });
    }

    fn download_tracks_to_cache(&mut self, tracks: Vec<Track>, ctx: &Context) {
        let Some(api) = self.api.clone() else {
            self.set_toast("Conéctate para descargar canciones.", true, false);
            return;
        };
        let to_download: Vec<Track> = tracks
            .into_iter()
            .filter(|t| !self.cached_ids.contains(&t.id) && !self.downloading_progress.contains_key(&t.id))
            .collect();
        if to_download.is_empty() {
            self.set_toast("Todas estas canciones ya están en caché local.", false, true);
            return;
        }

        let count = to_download.len();
        for t in &to_download {
            self.downloading_progress.insert(t.id.clone(), 0.01);
        }
        self.set_toast(
            format!(
                "Descargando {} {} al caché local...",
                count,
                if count == 1 { "canción" } else { "canciones" }
            ),
            false,
            false,
        );

        let tx = self.bg_tx.clone();
        let cache = self.cache.clone();
        let ctx = ctx.clone();

        thread::spawn(move || {
            for track in to_download {
                let tid = track.id.clone();
                let res = api.download_track_to_cache(&track, &cache, |pct| {
                    let _ = tx.send(BgEvent::TrackDownloadProgress {
                        track_id: tid.clone(),
                        progress: pct,
                    });
                    ctx.request_repaint();
                });
                match res {
                    Ok(_) => {
                        let _ = tx.send(BgEvent::TrackCached { track_id: track.id });
                    }
                    Err(error) => {
                        let _ = tx.send(BgEvent::TrackDownloadError {
                            track_id: track.id,
                            error,
                        });
                    }
                }
                ctx.request_repaint();
            }
        });
    }

    fn next_track(&mut self, ctx: &Context) {
        if self.queue.is_empty() {
            return;
        }
        let next = match self.current_index {
            Some(i) if i + 1 < self.queue.len() => Some(i + 1),
            Some(_) if self.repeat == RepeatMode::All => Some(0),
            None => Some(0),
            _ => None,
        };
        if let Some(n) = next {
            self.play_queue_index(n, false, ctx);
        }
    }

    fn prev_track(&mut self, ctx: &Context) {
        if self.queue.is_empty() {
            return;
        }
        let snap = self.audio.snapshot();
        if snap.position_secs > 3.0 {
            self.audio.seek(0.0);
            return;
        }
        let prev = match self.current_index {
            Some(i) if i > 0 => i - 1,
            Some(_) if self.repeat == RepeatMode::All => self.queue.len().saturating_sub(1),
            _ => 0,
        };
        self.play_queue_index(prev, false, ctx);
    }

    fn current_track(&self) -> Option<&Track> {
        self.current_index.and_then(|i| self.queue.get(i))
    }

    fn request_artwork(&mut self, track: &Track, ctx: &Context) {
        if self.artwork_textures.contains_key(&track.id)
            || self.artwork_pending.contains(&track.id)
            || self.artwork_missing.contains(&track.id)
        {
            return;
        }
        // Keep concurrent artwork fetches bounded so we stay ultra-lightweight
        if self.artwork_pending.len() >= 4 {
            return;
        }

        // Check local disk artwork cache first (works offline too!)
        if let Some(bytes) = self.cache.read_cached_artwork(&track.id) {
            if let Ok(img) = decode_to_color_image(&bytes) {
                let tex = ctx.load_texture(
                    format!("art_{}", track.id),
                    img,
                    TextureOptions::LINEAR,
                );
                self.artwork_textures.insert(track.id.clone(), tex);
                return;
            }
        }

        let Some(api) = self.api.clone() else {
            return;
        };

        self.artwork_pending.insert(track.id.clone());
        let tx = self.bg_tx.clone();
        let cache = self.cache.clone();
        let track_clone = track.clone();
        let ctx = ctx.clone();

        thread::spawn(move || {
            if let Some(bytes) = api.fetch_artwork_bytes(&track_clone, &cache) {
                if let Ok(image) = decode_to_color_image(&bytes) {
                    let _ = tx.send(BgEvent::ArtworkLoaded {
                        track_id: track_clone.id,
                        image,
                    });
                    ctx.request_repaint();
                    return;
                }
            }
            let _ = tx.send(BgEvent::ArtworkMissing {
                track_id: track_clone.id,
            });
            ctx.request_repaint();
        });
    }

    fn poll_background_events(&mut self, ctx: &Context) {
        let mut events = Vec::new();
        while let Ok(ev) = self.bg_rx.try_recv() {
            events.push(ev);
        }

        for ev in events {
            match ev {
                BgEvent::SessionRestored { api, username } => {
                    self.booting = false;
                    self.authenticated = true;
                    self.offline_mode = false;
                    self.logged_in_user = username;
                    self.api = Some(api);
                    self.trigger_library_refresh(ctx);
                }
                BgEvent::SessionNeedsLogin { message, can_offline } => {
                    self.booting = false;
                    self.has_offline_snapshot = can_offline || self.cache.load_snapshot().is_some();
                    if can_offline {
                        self.enter_offline_mode();
                    } else {
                        self.auth_error = message;
                    }
                }
                BgEvent::LoginSucceeded { api, username } => {
                    self.auth_busy = false;
                    self.authenticated = true;
                    self.offline_mode = false;
                    self.logged_in_user = username;
                    self.password_input.clear();
                    self.api = Some(api);
                    self.set_toast("Sesión iniciada correctamente.", false, true);
                    self.trigger_library_refresh(ctx);
                }
                BgEvent::LoginFailed(err) => {
                    self.auth_busy = false;
                    self.auth_error = Some(err);
                }
                BgEvent::LibraryLoaded {
                    tracks,
                    playlists,
                    history,
                    stats,
                } => {
                    self.loading_library = false;
                    self.tracks = tracks.clone();
                    self.playlists = playlists.clone();
                    self.history = history.clone();
                    self.stats = stats.clone();
                    self.refresh_cache_index();

                    let now_unix = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_secs())
                        .unwrap_or(0);
                    let snap = OfflineSnapshot {
                        saved_at_unix: now_unix,
                        username: self.logged_in_user.clone(),
                        tracks,
                        playlists,
                        history,
                        stats,
                    };
                    if self.cache.save_snapshot(&snap).is_ok() {
                        self.has_offline_snapshot = true;
                    }
                }
                BgEvent::LibraryError(err) => {
                    self.loading_library = false;
                    self.set_toast(err, true, false);
                }
                BgEvent::PlaylistDetailLoaded(detail) => {
                    self.playlist_details.insert(detail.id.clone(), detail);
                }
                BgEvent::FavoriteUpdated(updated) => {
                    for t in &mut self.tracks {
                        if t.id == updated.id {
                            t.is_favorite = updated.is_favorite;
                        }
                    }
                    for t in &mut self.queue {
                        if t.id == updated.id {
                            t.is_favorite = updated.is_favorite;
                        }
                    }
                    self.stats.total_favorites =
                        self.tracks.iter().filter(|t| t.is_favorite).count();
                }
                BgEvent::SyncFinished(res) => {
                    self.syncing_drive = false;
                    match res {
                        Ok(st) => {
                            self.set_toast(
                                format!(
                                    "Sincronización completa: {} pistas ({} nuevas).",
                                    st.files_found, st.tracks_added
                                ),
                                false,
                                true,
                            );
                            self.trigger_library_refresh(ctx);
                        }
                        Err(e) => {
                            self.set_toast(e, true, false);
                        }
                    }
                }
                BgEvent::TrackDownloadProgress { track_id, progress } => {
                    self.downloading_progress.insert(track_id, progress);
                }
                BgEvent::TrackReadyToPlay {
                    track_id,
                    path,
                    request_id,
                } => {
                    self.downloading_progress.remove(&track_id);
                    self.refresh_cache_index();
                    if self.loading_track_id.as_deref() == Some(&track_id) {
                        self.loading_track_id = None;
                    }
                    if request_id == self.play_request_seq {
                        let fallback = self
                            .current_track()
                            .and_then(|t| t.duration_ms)
                            .map(|ms| ms as f32 / 1000.0)
                            .unwrap_or(0.0);
                        self.audio.play_file(path, fallback);
                    }
                }
                BgEvent::TrackCached { track_id } => {
                    self.downloading_progress.remove(&track_id);
                    self.refresh_cache_index();
                }
                BgEvent::TrackDownloadError { track_id, error } => {
                    self.downloading_progress.remove(&track_id);
                    if self.loading_track_id.as_deref() == Some(&track_id) {
                        self.loading_track_id = None;
                    }
                    self.set_toast(error, true, false);
                }
                BgEvent::ArtworkLoaded { track_id, image } => {
                    self.artwork_pending.remove(&track_id);
                    let tex = ctx.load_texture(
                        format!("art_{track_id}"),
                        image,
                        TextureOptions::LINEAR,
                    );
                    self.artwork_textures.insert(track_id, tex);
                }
                BgEvent::ArtworkMissing { track_id } => {
                    self.artwork_pending.remove(&track_id);
                    self.artwork_missing.insert(track_id);
                }
            }
        }
    }

    fn handle_track_finished(&mut self, ctx: &Context) {
        let snap = self.audio.snapshot();
        if snap.finished_counter != self.last_finished_counter {
            self.last_finished_counter = snap.finished_counter;
            if self.repeat == RepeatMode::One {
                if let Some(idx) = self.current_index {
                    self.play_queue_index(idx, false, ctx);
                }
            } else {
                self.next_track(ctx);
            }
        }
    }

    fn handle_keyboard(&mut self, ctx: &Context) {
        if !self.authenticated || ctx.wants_keyboard_input() {
            return;
        }
        ctx.input(|i| {
            if i.key_pressed(egui::Key::Space) {
                self.audio.toggle_pause();
            }
            if i.key_pressed(egui::Key::Escape) && self.now_playing_open {
                self.now_playing_open = false;
            }
        });
    }

    fn render_artwork(&mut self, ui: &mut egui::Ui, track: &Track, size: f32, rounding: u8) {
        self.request_artwork(track, ui.ctx());
        let (rect, _) = ui.allocate_exact_size(Vec2::splat(size), Sense::hover());

        if let Some(tex) = self.artwork_textures.get(&track.id) {
            ui.painter().image(
                tex.id(),
                rect,
                egui::Rect::from_min_max(egui::pos2(0.0, 0.0), egui::pos2(1.0, 1.0)),
                Color32::WHITE,
            );
            ui.painter().rect_stroke(
                rect,
                CornerRadius::same(rounding),
                Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(255, 255, 255, 24)),
                egui::StrokeKind::Inside,
            );
        } else {
            let bg = theme::seed_color(&format!("{}-{}", track.artist, track.album));
            ui.painter()
                .rect_filled(rect, CornerRadius::same(rounding), bg);
            ui.painter().rect_stroke(
                rect,
                CornerRadius::same(rounding),
                Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(255, 255, 255, 30)),
                egui::StrokeKind::Inside,
            );
            let initial = track
                .album
                .chars()
                .next()
                .or_else(|| track.title.chars().next())
                .unwrap_or('♪')
                .to_uppercase()
                .to_string();
            ui.painter().text(
                rect.center(),
                egui::Align2::CENTER_CENTER,
                initial,
                egui::FontId::proportional((size * 0.42).clamp(13.0, 56.0)),
                Color32::from_rgba_unmultiplied(255, 255, 255, 210),
            );
        }
    }

    fn render_login_screen(&mut self, ctx: &Context) {
        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG_DEEP))
            .show(ctx, |ui| {
                ui.vertical_centered(|ui| {
                    ui.add_space(70.0);
                    theme::card_frame()
                        .inner_margin(Margin::same(28))
                        .show(ui, |ui| {
                            ui.set_width(390.0);
                            ui.vertical_centered(|ui| {
                                ui.label(
                                    RichText::new("BLACK MUSIC")
                                        .size(26.0)
                                        .strong()
                                        .color(Color32::WHITE),
                                );
                                ui.label(
                                    RichText::new("Cliente nativo en Rust · Cero Chrome · ~25 MB RAM")
                                        .size(12.0)
                                        .color(ACCENT_GREEN),
                                );
                            });

                            ui.add_space(20.0);

                            if self.booting {
                                ui.vertical_centered(|ui| {
                                    ui.spinner();
                                    ui.add_space(8.0);
                                    ui.label(
                                        RichText::new("Restaurando sesión privada (30 días)...")
                                            .color(TEXT_MUTED),
                                    );
                                });
                                return;
                            }

                            ui.label(RichText::new("URL del servidor").size(12.0).color(TEXT_MUTED));
                            ui.add_sized(
                                [360.0, 32.0],
                                egui::TextEdit::singleline(&mut self.server_url_input)
                                    .hint_text("https://tu-dominio.com"),
                            );

                            ui.add_space(10.0);
                            ui.label(RichText::new("Usuario").size(12.0).color(TEXT_MUTED));
                            ui.add_sized(
                                [360.0, 32.0],
                                egui::TextEdit::singleline(&mut self.username_input)
                                    .hint_text("usuario@dominio.com"),
                            );

                            ui.add_space(10.0);
                            ui.label(RichText::new("Contraseña").size(12.0).color(TEXT_MUTED));
                            let pass_resp = ui.add_sized(
                                [360.0, 32.0],
                                egui::TextEdit::singleline(&mut self.password_input)
                                    .password(true)
                                    .hint_text("••••••••••••"),
                            );
                            if pass_resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                                self.start_login(ctx);
                            }

                            ui.add_space(10.0);
                            ui.checkbox(
                                &mut self.remember_me_input,
                                RichText::new("Recordar sesión por 30 días").color(TEXT_MAIN),
                            );

                            if let Some(ref err) = self.auth_error {
                                ui.add_space(8.0);
                                Frame::new()
                                    .fill(Color32::from_rgba_unmultiplied(244, 63, 94, 30))
                                    .stroke(Stroke::new(1.0_f32, DANGER))
                                    .corner_radius(CornerRadius::same(8))
                                    .inner_margin(Margin::same(10))
                                    .show(ui, |ui| {
                                        ui.label(RichText::new(err).size(12.0).color(Color32::from_rgb(254, 205, 211)));
                                    });
                            }

                            ui.add_space(16.0);
                            let login_btn = ui.add_enabled(
                                !self.auth_busy,
                                Button::new(
                                    RichText::new(if self.auth_busy {
                                        "Conectando..."
                                    } else {
                                        "Iniciar sesión"
                                    })
                                    .size(14.0)
                                    .strong()
                                    .color(Color32::WHITE),
                                )
                                .fill(ACCENT_BLUE)
                                .min_size(Vec2::new(360.0, 38.0)),
                            );
                            if login_btn.clicked() {
                                self.start_login(ctx);
                            }

                            if self.has_offline_snapshot {
                                ui.add_space(10.0);
                                if ui
                                    .add(
                                        Button::new(
                                            RichText::new("Entrar en Modo Sin Conexión (caché local)")
                                                .size(12.5)
                                                .color(ACCENT_GREEN),
                                        )
                                        .fill(BG_HOVER)
                                        .min_size(Vec2::new(360.0, 34.0)),
                                    )
                                    .clicked()
                                {
                                    self.enter_offline_mode();
                                }
                            }
                        });
                });
            });
    }

    fn render_sidebar(&mut self, ctx: &Context) {
        let downloaded_count = self
            .tracks
            .iter()
            .filter(|t| self.cached_ids.contains(&t.id))
            .count();
        let fav_count = self.tracks.iter().filter(|t| t.is_favorite).count();

        egui::SidePanel::left("bm_sidebar")
            .exact_width(232.0)
            .resizable(false)
            .frame(
                Frame::new()
                    .fill(BG_SIDEBAR)
                    .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                    .inner_margin(Margin::symmetric(12, 14)),
            )
            .show(ctx, |ui| {
                // Brand
                ui.horizontal(|ui| {
                    let (rect, _) = ui.allocate_exact_size(Vec2::splat(34.0), Sense::hover());
                    ui.painter().rect_filled(rect, CornerRadius::same(9), ACCENT_BLUE);
                    ui.painter().text(
                        rect.center(),
                        egui::Align2::CENTER_CENTER,
                        "BM",
                        egui::FontId::proportional(14.0),
                        Color32::WHITE,
                    );
                    ui.vertical(|ui| {
                        ui.label(RichText::new("Black Music").size(15.0).strong().color(Color32::WHITE));
                        ui.label(
                            RichText::new("RUST NATIVO · PRIVADO")
                                .size(9.5)
                                .color(ACCENT_GREEN),
                        );
                    });
                });

                ui.add_space(16.0);

                // Primary Nav Items
                let items: [(&str, Route, Option<(usize, Color32)>); 6] = [
                    ("⌂  Inicio", Route::Home, None),
                    ("♫  Biblioteca", Route::LibraryAll, None),
                    ("♥  Favoritos", Route::Favorites, (fav_count > 0).then_some((fav_count, ACCENT_BLUE_LIGHT))),
                    ("⬇  Descargadas", Route::DownloadsTracks, (downloaded_count > 0).then_some((downloaded_count, ACCENT_GREEN))),
                    ("◷  Recientes", Route::Recent, None),
                    ("⚙  Ajustes / Caché", Route::Settings, None),
                ];

                for (label, target, badge) in items {
                    let active = self.is_nav_active(&target);
                    let fill = if active { BG_HOVER } else { Color32::TRANSPARENT };
                    let stroke = if active {
                        Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(0, 102, 255, 90))
                    } else {
                        Stroke::NONE
                    };

                    let resp = Frame::new()
                        .fill(fill)
                        .stroke(stroke)
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(Margin::symmetric(10, 7))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                ui.label(
                                    RichText::new(label)
                                        .size(13.5)
                                        .strong()
                                        .color(if active { Color32::WHITE } else { TEXT_MUTED }),
                                );
                                if let Some((cnt, color)) = badge {
                                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                        ui.label(
                                            RichText::new(cnt.to_string())
                                                .size(11.0)
                                                .strong()
                                                .color(color),
                                        );
                                    });
                                }
                            });
                        })
                        .response
                        .interact(Sense::click());

                    if resp.clicked() {
                        self.now_playing_open = false;
                        self.navigate(target);
                    }
                }

                ui.add_space(12.0);
                ui.separator();
                ui.add_space(6.0);
                ui.label(
                    RichText::new("PLAYLISTS")
                        .size(10.5)
                        .strong()
                        .color(TEXT_DIM),
                );
                ui.add_space(4.0);

                // Playlists scrollable area
                let playlists_clone = self.playlists.clone();
                let avail_h = (ui.available_height() - 62.0).max(60.0);
                ScrollArea::vertical().max_height(avail_h).show(ui, |ui| {
                    if playlists_clone.is_empty() {
                        ui.label(RichText::new("Sin playlists aún").size(12.0).color(TEXT_DIM));
                    } else {
                        for pl in playlists_clone {
                            let is_active = self.route == Route::Playlist(pl.id.clone());
                            let pl_color = theme::parse_hex_color(&pl.cover_color);
                            let resp = Frame::new()
                                .fill(if is_active { BG_HOVER } else { Color32::TRANSPARENT })
                                .corner_radius(CornerRadius::same(8))
                                .inner_margin(Margin::symmetric(8, 5))
                                .show(ui, |ui| {
                                    ui.set_width(ui.available_width());
                                    ui.horizontal(|ui| {
                                        let (dot, _) = ui.allocate_exact_size(Vec2::splat(8.0), Sense::hover());
                                        ui.painter().circle_filled(dot.center(), 4.0, pl_color);
                                        ui.label(
                                            RichText::new(&pl.name)
                                                .size(12.5)
                                                .color(if is_active { Color32::WHITE } else { TEXT_MUTED }),
                                        );
                                        ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                            ui.label(
                                                RichText::new(pl.track_count.to_string())
                                                    .size(11.0)
                                                    .color(TEXT_DIM),
                                            );
                                        });
                                    });
                                })
                                .response
                                .interact(Sense::click());

                            if resp.clicked() {
                                self.now_playing_open = false;
                                self.navigate(Route::Playlist(pl.id));
                            }
                        }
                    }
                });

                // Footer user + logout
                ui.with_layout(Layout::bottom_up(Align::LEFT), |ui| {
                    Frame::new()
                        .fill(BG_CARD)
                        .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(Margin::symmetric(10, 8))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                ui.vertical(|ui| {
                                    ui.label(
                                        RichText::new(&self.logged_in_user)
                                            .size(11.5)
                                            .strong()
                                            .color(TEXT_MAIN),
                                    );
                                    ui.label(
                                        RichText::new(if self.offline_mode {
                                            "Modo sin conexión"
                                        } else {
                                            "Sesión privada"
                                        })
                                        .size(10.0)
                                        .color(if self.offline_mode { AMBER } else { TEXT_DIM }),
                                    );
                                });
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    if ui
                                        .add(
                                            Button::new(RichText::new("Salir").size(11.0).color(DANGER))
                                                .fill(Color32::from_rgba_unmultiplied(244, 63, 94, 24)),
                                        )
                                        .clicked()
                                    {
                                        self.logout();
                                    }
                                });
                            });
                        });
                });
            });
    }

    fn is_nav_active(&self, target: &Route) -> bool {
        match (target, &self.route) {
            (Route::Home, Route::Home) => true,
            (
                Route::LibraryAll,
                Route::LibraryAll
                | Route::LibraryArtists
                | Route::ArtistDetail(_)
                | Route::LibraryAlbums
                | Route::AlbumDetail { .. },
            ) => true,
            (
                Route::DownloadsTracks,
                Route::DownloadsTracks
                | Route::DownloadsArtists
                | Route::DownloadsArtistDetail(_)
                | Route::DownloadsAlbums
                | Route::DownloadsAlbumDetail(_),
            ) => true,
            (a, b) => a == b,
        }
    }

    fn render_top_bar(&mut self, ctx: &Context) {
        egui::TopBottomPanel::top("bm_topbar")
            .exact_height(52.0)
            .frame(
                Frame::new()
                    .fill(BG_DEEP)
                    .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                    .inner_margin(Margin::symmetric(16, 8)),
            )
            .show(ctx, |ui| {
                ui.horizontal_centered(|ui| {
                    let can_back = !self.nav_history.is_empty() || self.route != Route::Home;
                    if ui
                        .add_enabled(
                            can_back,
                            Button::new(RichText::new("←").size(15.0).strong())
                                .fill(BG_CARD)
                                .min_size(Vec2::new(32.0, 30.0)),
                        )
                        .on_hover_text("Atrás")
                        .clicked()
                    {
                        self.now_playing_open = false;
                        self.go_back();
                    }

                    ui.add_space(6.0);
                    let search_resp = ui.add_sized(
                        [320.0, 30.0],
                        egui::TextEdit::singleline(&mut self.search_query)
                            .hint_text("Buscar canciones, artistas o álbumes..."),
                    );
                    if search_resp.changed() && !self.search_query.trim().is_empty() {
                        if matches!(self.route, Route::Home | Route::Settings) {
                            self.navigate(Route::LibraryAll);
                        }
                    }
                    if !self.search_query.is_empty()
                        && ui.button(RichText::new("✕").size(11.0)).clicked()
                    {
                        self.search_query.clear();
                    }

                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if self.offline_mode {
                            Frame::new()
                                .fill(Color32::from_rgba_unmultiplied(245, 158, 11, 30))
                                .stroke(Stroke::new(1.0_f32, AMBER))
                                .corner_radius(CornerRadius::same(12))
                                .inner_margin(Margin::symmetric(10, 4))
                                .show(ui, |ui| {
                                    ui.label(
                                        RichText::new("Sin conexión · Caché local")
                                            .size(11.5)
                                            .strong()
                                            .color(AMBER),
                                    );
                                });
                        } else {
                            let sync_label = if self.syncing_drive {
                                "Sincronizando..."
                            } else {
                                "↻ Sincronizar Drive"
                            };
                            if ui
                                .add_enabled(
                                    !self.syncing_drive,
                                    Button::new(RichText::new(sync_label).size(12.0).color(ACCENT_BLUE_LIGHT))
                                        .fill(BG_CARD),
                                )
                                .clicked()
                            {
                                self.start_drive_sync(ctx);
                            }

                            if ui
                                .add_enabled(
                                    !self.loading_library,
                                    Button::new(RichText::new("Recargar").size(12.0)).fill(BG_CARD),
                                )
                                .clicked()
                            {
                                self.trigger_library_refresh(ctx);
                            }
                        }

                        if !self.downloading_progress.is_empty() {
                            ui.label(
                                RichText::new(format!(
                                    "⬇ Descargando ({})...",
                                    self.downloading_progress.len()
                                ))
                                .size(11.5)
                                .color(ACCENT_GREEN),
                            );
                        }
                    });
                });
            });
    }

    fn render_player_bar(&mut self, ctx: &Context) {
        if self.now_playing_open {
            return;
        }
        let snap = self.audio.snapshot();
        let current = self.current_track().cloned();
        let is_loading = self.loading_track_id.is_some();

        egui::TopBottomPanel::bottom("bm_player_bar")
            .exact_height(84.0)
            .frame(
                Frame::new()
                    .fill(BG_SIDEBAR)
                    .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                    .inner_margin(Margin::symmetric(16, 10)),
            )
            .show(ctx, |ui| {
                let total_w = ui.available_width();
                let left_w = (total_w * 0.28).clamp(210.0, 320.0);
                let right_w = (total_w * 0.24).clamp(180.0, 260.0);
                let center_w = (total_w - left_w - right_w - 24.0).max(240.0);

                ui.horizontal_centered(|ui| {
                    // Left: Track info
                    ui.allocate_ui_with_layout(
                        Vec2::new(left_w, 62.0),
                        Layout::left_to_right(Align::Center),
                        |ui| {
                            if let Some(ref track) = current {
                                let art_resp = ui
                                    .horizontal(|ui| {
                                        self.render_artwork(ui, track, 50.0, 8);
                                        ui.add_space(6.0);
                                        ui.vertical(|ui| {
                                            ui.label(
                                                RichText::new(&track.title)
                                                    .size(13.0)
                                                    .strong()
                                                    .color(Color32::WHITE),
                                            );
                                            let subtitle = if track.album.is_empty() {
                                                track.artist.clone()
                                            } else {
                                                format!("{} · {}", track.artist, track.album)
                                            };
                                            ui.label(
                                                RichText::new(subtitle).size(11.5).color(TEXT_MUTED),
                                            );
                                            if self.cached_ids.contains(&track.id) {
                                                ui.label(
                                                    RichText::new("⚡ En caché local")
                                                        .size(10.0)
                                                        .color(ACCENT_GREEN),
                                                );
                                            }
                                        });
                                    })
                                    .response
                                    .interact(Sense::click());
                                if art_resp.clicked() {
                                    self.now_playing_open = true;
                                }
                            } else {
                                ui.label(
                                    RichText::new("Elige una canción para reproducir")
                                        .size(12.5)
                                        .color(TEXT_DIM),
                                );
                            }
                        },
                    );

                    // Center: Transport + Scrubber
                    ui.allocate_ui_with_layout(
                        Vec2::new(center_w, 62.0),
                        Layout::top_down(Align::Center),
                        |ui| {
                            ui.horizontal(|ui| {
                                let sh_color = if self.shuffle { ACCENT_GREEN } else { TEXT_MUTED };
                                if ui
                                    .add(Button::new(RichText::new("⇄").color(sh_color)).frame(false))
                                    .on_hover_text("Aleatorio")
                                    .clicked()
                                {
                                    self.shuffle = !self.shuffle;
                                }
                                if ui
                                    .add(Button::new(RichText::new("⏮").size(16.0)).frame(false))
                                    .on_hover_text("Anterior")
                                    .clicked()
                                {
                                    self.prev_track(ctx);
                                }

                                let play_txt = if is_loading {
                                    "…"
                                } else if snap.is_playing {
                                    "⏸"
                                } else {
                                    "▶"
                                };
                                if ui
                                    .add(
                                        Button::new(
                                            RichText::new(play_txt).size(16.0).strong().color(Color32::WHITE),
                                        )
                                        .fill(ACCENT_BLUE)
                                        .corner_radius(CornerRadius::same(18))
                                        .min_size(Vec2::splat(34.0)),
                                    )
                                    .clicked()
                                {
                                    self.audio.toggle_pause();
                                }

                                if ui
                                    .add(Button::new(RichText::new("⏭").size(16.0)).frame(false))
                                    .on_hover_text("Siguiente")
                                    .clicked()
                                {
                                    self.next_track(ctx);
                                }

                                let (rep_lbl, rep_col) = match self.repeat {
                                    RepeatMode::Off => ("↻", TEXT_MUTED),
                                    RepeatMode::All => ("↻", ACCENT_GREEN),
                                    RepeatMode::One => ("↻1", ACCENT_GREEN),
                                };
                                if ui
                                    .add(Button::new(RichText::new(rep_lbl).color(rep_col)).frame(false))
                                    .on_hover_text("Repetir")
                                    .clicked()
                                {
                                    self.repeat = match self.repeat {
                                        RepeatMode::Off => RepeatMode::All,
                                        RepeatMode::All => RepeatMode::One,
                                        RepeatMode::One => RepeatMode::Off,
                                    };
                                }
                            });

                            // Scrubber row
                            let dur = snap.duration_secs.max(0.0);
                            let mut pos = self.scrubbing_secs.unwrap_or(snap.position_secs);
                            ui.horizontal(|ui| {
                                ui.label(
                                    RichText::new(format_duration_secs(pos))
                                        .size(10.5)
                                        .monospace()
                                        .color(TEXT_MUTED),
                                );
                                let slider = egui::Slider::new(&mut pos, 0.0..=dur.max(1.0))
                                    .show_value(false);
                                ui.spacing_mut().slider_width = (center_w - 110.0).max(120.0);
                                let resp = ui.add_enabled(dur > 0.0, slider);
                                if resp.dragged() {
                                    self.scrubbing_secs = Some(pos);
                                }
                                if resp.drag_stopped() || (resp.changed() && !resp.dragged()) {
                                    self.scrubbing_secs = None;
                                    self.audio.seek(pos);
                                }
                                ui.label(
                                    RichText::new(if dur > 0.0 {
                                        format_duration_secs(dur)
                                    } else {
                                        "--:--".to_string()
                                    })
                                    .size(10.5)
                                    .monospace()
                                    .color(TEXT_MUTED),
                                );
                            });
                        },
                    );

                    // Right: Favorite + Expand + Volume
                    ui.allocate_ui_with_layout(
                        Vec2::new(right_w, 62.0),
                        Layout::right_to_left(Align::Center),
                        |ui| {
                            ui.spacing_mut().slider_width = 86.0;
                            let vol_resp = ui.add(
                                egui::Slider::new(&mut self.volume, 0.0..=1.0).show_value(false),
                            );
                            if vol_resp.changed() {
                                self.audio.set_volume(self.volume);
                            }
                            ui.label(RichText::new("🔊").size(13.0).color(TEXT_MUTED));

                            if let Some(ref track) = current {
                                if ui
                                    .add(
                                        Button::new(RichText::new("⤢").size(14.0).color(ACCENT_BLUE_LIGHT))
                                            .fill(BG_CARD),
                                    )
                                    .on_hover_text("Ver en grande")
                                    .clicked()
                                {
                                    self.now_playing_open = true;
                                }

                                let heart_col = if track.is_favorite { ACCENT_GREEN } else { TEXT_MUTED };
                                if ui
                                    .add(Button::new(RichText::new("♥").size(15.0).color(heart_col)).frame(false))
                                    .on_hover_text("Favorito")
                                    .clicked()
                                {
                                    self.toggle_favorite(track.id.clone(), ctx);
                                }
                            }
                        },
                    );
                });
            });
    }

    fn render_now_playing_view(&mut self, ctx: &Context) {
        let Some(track) = self.current_track().cloned() else {
            self.now_playing_open = false;
            return;
        };
        let snap = self.audio.snapshot();
        let is_loading = self.loading_track_id.is_some();

        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG_DEEP).inner_margin(Margin::same(24)))
            .show(ctx, |ui| {
                // Header
                ui.horizontal(|ui| {
                    if ui
                        .add(
                            Button::new(RichText::new("⌄ Minimizar").size(13.0).strong())
                                .fill(BG_CARD),
                        )
                        .clicked()
                    {
                        self.now_playing_open = false;
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if self.cached_ids.contains(&track.id) {
                            ui.label(
                                RichText::new("⚡ Reproduciendo desde caché local (0 KB)")
                                    .size(12.0)
                                    .color(ACCENT_GREEN),
                            );
                        }
                    });
                });

                ui.add_space(18.0);

                ui.columns(2, |cols| {
                    // Left Column: Big Cover + Metadata + Controls
                    cols[0].vertical_centered(|ui| {
                        self.render_artwork(ui, &track, 290.0, 18);
                        ui.add_space(18.0);
                        ui.label(
                            RichText::new(&track.title)
                                .size(22.0)
                                .strong()
                                .color(Color32::WHITE),
                        );
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            ui.add_space(20.0);
                            if ui
                                .add(
                                    Button::new(
                                        RichText::new(if track.artist.is_empty() {
                                            "Artista desconocido"
                                        } else {
                                            &track.artist
                                        })
                                        .size(14.0)
                                        .color(ACCENT_BLUE_LIGHT),
                                    )
                                    .frame(false),
                                )
                                .clicked()
                            {
                                let a = if track.artist.is_empty() {
                                    "Artista desconocido".to_string()
                                } else {
                                    track.artist.clone()
                                };
                                self.now_playing_open = false;
                                self.navigate(Route::ArtistDetail(a));
                            }
                            if !track.album.is_empty() {
                                ui.label(RichText::new("·").color(TEXT_DIM));
                                if ui
                                    .add(
                                        Button::new(
                                            RichText::new(&track.album)
                                                .size(14.0)
                                                .color(TEXT_MUTED),
                                        )
                                        .frame(false),
                                    )
                                    .clicked()
                                {
                                    self.now_playing_open = false;
                                    self.navigate(Route::AlbumDetail {
                                        album: track.album.clone(),
                                        artist: None,
                                        from_artist: false,
                                    });
                                }
                            }
                        });

                        if let Some(ref err) = snap.last_error {
                            ui.add_space(6.0);
                            ui.label(RichText::new(err).size(12.0).color(DANGER));
                        }

                        ui.add_space(14.0);
                        let dur = snap.duration_secs.max(0.0);
                        let mut pos = self.scrubbing_secs.unwrap_or(snap.position_secs);
                        ui.horizontal(|ui| {
                            ui.label(
                                RichText::new(format_duration_secs(pos))
                                    .size(11.5)
                                    .monospace()
                                    .color(TEXT_MUTED),
                            );
                            ui.spacing_mut().slider_width = (ui.available_width() - 95.0).max(160.0);
                            let resp = ui.add_enabled(
                                dur > 0.0,
                                egui::Slider::new(&mut pos, 0.0..=dur.max(1.0)).show_value(false),
                            );
                            if resp.dragged() {
                                self.scrubbing_secs = Some(pos);
                            }
                            if resp.drag_stopped() || (resp.changed() && !resp.dragged()) {
                                self.scrubbing_secs = None;
                                self.audio.seek(pos);
                            }
                            ui.label(
                                RichText::new(if dur > 0.0 {
                                    format_duration_secs(dur)
                                } else {
                                    "--:--".to_string()
                                })
                                .size(11.5)
                                .monospace()
                                .color(TEXT_MUTED),
                            );
                        });

                        ui.add_space(14.0);
                        ui.horizontal(|ui| {
                            ui.add_space(((ui.available_width() - 280.0) / 2.0).max(0.0));
                            let sh_col = if self.shuffle { ACCENT_GREEN } else { TEXT_MUTED };
                            if ui
                                .add(Button::new(RichText::new("⇄").size(18.0).color(sh_col)).frame(false))
                                .clicked()
                            {
                                self.shuffle = !self.shuffle;
                            }
                            ui.add_space(12.0);
                            if ui
                                .add(Button::new(RichText::new("⏮").size(22.0)).frame(false))
                                .clicked()
                            {
                                self.prev_track(ctx);
                            }
                            ui.add_space(12.0);
                            let play_txt = if is_loading {
                                "…"
                            } else if snap.is_playing {
                                "⏸"
                            } else {
                                "▶"
                            };
                            if ui
                                .add(
                                    Button::new(
                                        RichText::new(play_txt).size(22.0).strong().color(Color32::WHITE),
                                    )
                                    .fill(ACCENT_BLUE)
                                    .corner_radius(CornerRadius::same(28))
                                    .min_size(Vec2::splat(52.0)),
                                )
                                .clicked()
                            {
                                self.audio.toggle_pause();
                            }
                            ui.add_space(12.0);
                            if ui
                                .add(Button::new(RichText::new("⏭").size(22.0)).frame(false))
                                .clicked()
                            {
                                self.next_track(ctx);
                            }
                            ui.add_space(12.0);
                            let (rep_lbl, rep_col) = match self.repeat {
                                RepeatMode::Off => ("↻", TEXT_MUTED),
                                RepeatMode::All => ("↻", ACCENT_GREEN),
                                RepeatMode::One => ("↻1", ACCENT_GREEN),
                            };
                            if ui
                                .add(Button::new(RichText::new(rep_lbl).size(18.0).color(rep_col)).frame(false))
                                .clicked()
                            {
                                self.repeat = match self.repeat {
                                    RepeatMode::Off => RepeatMode::All,
                                    RepeatMode::All => RepeatMode::One,
                                    RepeatMode::One => RepeatMode::Off,
                                };
                            }
                            ui.add_space(12.0);
                            let heart_col = if track.is_favorite { ACCENT_GREEN } else { TEXT_MUTED };
                            if ui
                                .add(Button::new(RichText::new("♥").size(20.0).color(heart_col)).frame(false))
                                .clicked()
                            {
                                self.toggle_favorite(track.id.clone(), ctx);
                            }
                        });

                        ui.add_space(12.0);
                        ui.horizontal(|ui| {
                            ui.add_space(((ui.available_width() - 210.0) / 2.0).max(0.0));
                            ui.label(RichText::new("🔊").color(TEXT_MUTED));
                            ui.spacing_mut().slider_width = 140.0;
                            if ui
                                .add(egui::Slider::new(&mut self.volume, 0.0..=1.0).show_value(false))
                                .changed()
                            {
                                self.audio.set_volume(self.volume);
                            }
                            ui.label(
                                RichText::new(format!("{}%", (self.volume * 100.0).round() as u32))
                                    .size(11.0)
                                    .monospace()
                                    .color(TEXT_MUTED),
                            );
                        });
                    });

                    // Right Column: Up Next Queue
                    theme::card_frame().show(&mut cols[1], |ui| {
                        let cur_idx = self.current_index.unwrap_or(0);
                        let up_next: Vec<(usize, Track)> = self
                            .queue
                            .iter()
                            .enumerate()
                            .skip(cur_idx + 1)
                            .map(|(i, t)| (i, t.clone()))
                            .collect();

                        ui.label(
                            RichText::new(format!("A continuación ({})", up_next.len()))
                                .size(14.5)
                                .strong()
                                .color(Color32::WHITE),
                        );
                        ui.add_space(8.0);
                        ui.separator();
                        ui.add_space(6.0);

                        ScrollArea::vertical().show(ui, |ui| {
                            if up_next.is_empty() {
                                ui.label(
                                    RichText::new("No hay más canciones en la cola.")
                                        .color(TEXT_DIM),
                                );
                            } else {
                                for (idx, t) in up_next {
                                    let row = Frame::new()
                                        .fill(Color32::TRANSPARENT)
                                        .corner_radius(CornerRadius::same(8))
                                        .inner_margin(Margin::symmetric(8, 6))
                                        .show(ui, |ui| {
                                            ui.set_width(ui.available_width());
                                            ui.horizontal(|ui| {
                                                self.render_artwork(ui, &t, 34.0, 6);
                                                ui.vertical(|ui| {
                                                    ui.label(
                                                        RichText::new(&t.title)
                                                            .size(12.5)
                                                            .strong()
                                                            .color(TEXT_MAIN),
                                                    );
                                                    ui.label(
                                                        RichText::new(&t.artist)
                                                            .size(11.0)
                                                            .color(TEXT_MUTED),
                                                    );
                                                });
                                                ui.with_layout(
                                                    Layout::right_to_left(Align::Center),
                                                    |ui| {
                                                        ui.label(
                                                            RichText::new(format_duration_ms(
                                                                t.duration_ms,
                                                            ))
                                                            .size(11.0)
                                                            .monospace()
                                                            .color(TEXT_DIM),
                                                        );
                                                    },
                                                );
                                            });
                                        })
                                        .response
                                        .interact(Sense::click());
                                    if row.clicked() {
                                        self.play_queue_index(idx, false, ctx);
                                    }
                                }
                            }
                        });
                    });
                });
            });
    }

    fn render_main_content(&mut self, ctx: &Context) {
        if self.now_playing_open {
            self.render_now_playing_view(ctx);
            return;
        }

        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG_DEEP).inner_margin(Margin::same(20)))
            .show(ctx, |ui| {
                // Optional toast banner
                if let Some(toast) = self.toast.clone() {
                    let (bg, border, fg) = if toast.is_error {
                        (
                            Color32::from_rgba_unmultiplied(244, 63, 94, 28),
                            DANGER,
                            Color32::from_rgb(254, 205, 211),
                        )
                    } else if toast.is_success {
                        (
                            Color32::from_rgba_unmultiplied(0, 255, 102, 22),
                            ACCENT_GREEN,
                            Color32::from_rgb(209, 250, 229),
                        )
                    } else {
                        (
                            Color32::from_rgba_unmultiplied(0, 102, 255, 28),
                            ACCENT_BLUE,
                            ACCENT_BLUE_LIGHT,
                        )
                    };
                    Frame::new()
                        .fill(bg)
                        .stroke(Stroke::new(1.0_f32, border))
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(Margin::symmetric(12, 8))
                        .show(ui, |ui| {
                            ui.horizontal(|ui| {
                                ui.label(RichText::new(&toast.text).size(12.5).color(fg));
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    if ui.button(RichText::new("✕").size(11.0)).clicked() {
                                        self.toast = None;
                                    }
                                });
                            });
                        });
                    ui.add_space(10.0);
                }

                ScrollArea::vertical().auto_shrink([false; 2]).show(ui, |ui| {
                    let route = self.route.clone();
                    match route {
                        Route::Home => self.render_home_view(ui, ctx),
                        Route::LibraryAll => self.render_library_tracks_view(ui, ctx),
                        Route::LibraryArtists => self.render_artists_catalog(ui, ctx, false),
                        Route::ArtistDetail(artist) => self.render_artist_detail(ui, ctx, &artist),
                        Route::LibraryAlbums => self.render_albums_catalog(ui, ctx, false),
                        Route::AlbumDetail {
                            album,
                            artist,
                            from_artist,
                        } => self.render_album_detail(ui, ctx, &album, artist.as_deref(), from_artist),
                        Route::Favorites => self.render_favorites_view(ui, ctx),
                        Route::DownloadsTracks => self.render_downloads_view(ui, ctx, None, None),
                        Route::DownloadsArtists => self.render_artists_catalog(ui, ctx, true),
                        Route::DownloadsArtistDetail(a) => {
                            self.render_downloads_view(ui, ctx, Some(a), None)
                        }
                        Route::DownloadsAlbums => self.render_albums_catalog(ui, ctx, true),
                        Route::DownloadsAlbumDetail(al) => {
                            self.render_downloads_view(ui, ctx, None, Some(al))
                        }
                        Route::Recent => self.render_recent_view(ui, ctx),
                        Route::Playlist(id) => self.render_playlist_view(ui, ctx, &id),
                        Route::Settings => self.render_settings_view(ui, ctx),
                    }
                });
            });
    }

    fn render_home_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(
                    RichText::new("REPRODUCTOR NATIVO EN RUST")
                        .size(10.5)
                        .strong()
                        .color(ACCENT_BLUE_BRIGHT),
                );
                ui.label(
                    RichText::new(format!("Hola, {}", self.logged_in_user))
                        .size(26.0)
                        .strong()
                        .color(Color32::WHITE),
                );
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !self.tracks.is_empty() {
                    if ui
                        .add(
                            Button::new(RichText::new("⇄ Aleatorio").size(13.0))
                                .fill(BG_CARD),
                        )
                        .clicked()
                    {
                        self.play_list(self.tracks.clone(), 0, true, ctx);
                    }
                    if ui
                        .add(
                            Button::new(
                                RichText::new("▶ Reproducir todo")
                                    .size(13.0)
                                    .strong()
                                    .color(Color32::WHITE),
                            )
                            .fill(ACCENT_BLUE),
                        )
                        .clicked()
                    {
                        self.play_list(self.tracks.clone(), 0, false, ctx);
                    }
                }
            });
        });

        ui.add_space(16.0);

        let downloaded_count = self
            .tracks
            .iter()
            .filter(|t| self.cached_ids.contains(&t.id))
            .count();
        let fav_count = self.tracks.iter().filter(|t| t.is_favorite).count();

        // 5 Quick Shortcut Cards (Apple Music / Spotify style)
        ui.columns(5, |cols| {
            let cards = [
                ("Artistas", self.stats.total_artists.to_string(), "Explorar discografías", ACCENT_BLUE_BRIGHT, Route::LibraryArtists),
                ("Álbumes", self.stats.total_albums.to_string(), "Ordenados por pista", ACCENT_BLUE_LIGHT, Route::LibraryAlbums),
                ("Descargadas", downloaded_count.to_string(), "En caché local (0 KB)", ACCENT_GREEN, Route::DownloadsTracks),
                ("Favoritos", fav_count.to_string(), "Tus pistas favoritas", ACCENT_GREEN, Route::Favorites),
                ("Recientes", self.history.len().to_string(), "Escuchado último", ACCENT_BLUE_LIGHT, Route::Recent),
            ];
            for (i, (title, value, sub, color, route)) in cards.into_iter().enumerate() {
                let resp = theme::card_frame()
                    .show(&mut cols[i], |ui| {
                        ui.set_width(ui.available_width());
                        ui.label(RichText::new(title).size(12.0).color(TEXT_MUTED));
                        ui.add_space(4.0);
                        ui.label(RichText::new(value).size(22.0).strong().monospace().color(color));
                        ui.label(RichText::new(sub).size(10.5).color(TEXT_DIM));
                    })
                    .response
                    .interact(Sense::click());
                if resp.clicked() {
                    self.navigate(route);
                }
            }
        });

        ui.add_space(20.0);
        ui.label(
            RichText::new("Escuchado recientemente")
                .size(16.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(8.0);
        let recent_tracks: Vec<Track> = self
            .history
            .iter()
            .take(12)
            .map(|h| h.track.clone())
            .collect();
        if recent_tracks.is_empty() {
            ui.label(
                RichText::new("Reproduce alguna canción de tu Biblioteca para ver tu historial aquí.")
                    .color(TEXT_DIM),
            );
        } else {
            self.render_track_table(ui, ctx, &recent_tracks, false, false, None);
        }
    }

    fn render_library_tabs(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            let tabs = [
                ("Todas", Route::LibraryAll),
                ("Por Artista", Route::LibraryArtists),
                ("Por Álbum", Route::LibraryAlbums),
                ("⬇ Descargadas", Route::DownloadsTracks),
            ];
            for (label, target) in tabs {
                let active = match (&target, &self.route) {
                    (Route::LibraryAll, Route::LibraryAll) => true,
                    (Route::LibraryArtists, Route::LibraryArtists | Route::ArtistDetail(_)) => true,
                    (Route::LibraryAlbums, Route::LibraryAlbums | Route::AlbumDetail { .. }) => true,
                    (Route::DownloadsTracks, Route::DownloadsTracks) => true,
                    _ => false,
                };
                let fill = if active {
                    if target == Route::DownloadsTracks {
                        ACCENT_GREEN
                    } else {
                        ACCENT_BLUE
                    }
                } else {
                    BG_CARD
                };
                let fg = if active && target == Route::DownloadsTracks {
                    BG_DEEP
                } else if active {
                    Color32::WHITE
                } else {
                    TEXT_MUTED
                };
                if ui
                    .add(Button::new(RichText::new(label).size(12.5).strong().color(fg)).fill(fill))
                    .clicked()
                {
                    self.navigate(target);
                }
            }
        });
    }

    fn render_library_tracks_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        let q = normalize_search(self.search_query.trim());
        let mut list: Vec<Track> = self
            .tracks
            .iter()
            .filter(|t| {
                if q.is_empty() {
                    return true;
                }
                let hay = normalize_search(&format!("{} {} {} {}", t.title, t.artist, t.album, t.name));
                hay.contains(&q)
            })
            .cloned()
            .collect();
        list.sort_by(|a, b| normalize_search(&a.title).cmp(&normalize_search(&b.title)));

        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(RichText::new("Biblioteca").size(24.0).strong().color(Color32::WHITE));
                ui.label(
                    RichText::new(format!("{} canciones", list.len()))
                        .size(12.5)
                        .color(TEXT_MUTED),
                );
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !list.is_empty() {
                    if ui.add(Button::new("⇄ Aleatorio").fill(BG_CARD)).clicked() {
                        self.play_list(list.clone(), 0, true, ctx);
                    }
                    if ui
                        .add(
                            Button::new(RichText::new("▶ Reproducir").strong().color(Color32::WHITE))
                                .fill(ACCENT_BLUE),
                        )
                        .clicked()
                    {
                        self.play_list(list.clone(), 0, false, ctx);
                    }
                }
            });
        });

        ui.add_space(10.0);
        self.render_library_tabs(ui);
        ui.add_space(12.0);
        self.render_track_table(ui, ctx, &list, false, false, None);
    }

    fn render_artists_catalog(&mut self, ui: &mut egui::Ui, ctx: &Context, only_cached: bool) {
        let q = normalize_search(self.search_query.trim());
        let mut groups: BTreeMap<String, Vec<Track>> = BTreeMap::new();
        for t in &self.tracks {
            if only_cached && !self.cached_ids.contains(&t.id) {
                continue;
            }
            let key = if t.artist.trim().is_empty() {
                "Artista desconocido".to_string()
            } else {
                t.artist.clone()
            };
            if !q.is_empty() && !normalize_search(&key).contains(&q) {
                continue;
            }
            groups.entry(key).or_default().push(t.clone());
        }

        ui.label(
            RichText::new(if only_cached {
                "Artistas descargados"
            } else {
                "Artistas"
            })
            .size(24.0)
            .strong()
            .color(Color32::WHITE),
        );
        ui.label(
            RichText::new(format!("{} artistas", groups.len()))
                .size(12.5)
                .color(TEXT_MUTED),
        );
        ui.add_space(10.0);
        if only_cached {
            self.render_downloads_tabs(ui);
        } else {
            self.render_library_tabs(ui);
        }
        ui.add_space(12.0);

        let cols_count = ((ui.available_width() / 175.0).floor() as usize).clamp(2, 6);
        let items: Vec<(String, Vec<Track>)> = groups.into_iter().collect();

        for chunk in items.chunks(cols_count) {
            ui.columns(cols_count, |cols| {
                for (i, (artist, tracks)) in chunk.iter().enumerate() {
                    let cover = tracks
                        .iter()
                        .find(|t| t.artwork_url.is_some())
                        .unwrap_or(&tracks[0])
                        .clone();
                    let album_count: HashSet<&str> = tracks
                        .iter()
                        .map(|t| if t.album.is_empty() { "Sin álbum" } else { t.album.as_str() })
                        .collect();

                    let resp = theme::card_frame()
                        .show(&mut cols[i], |ui| {
                            ui.vertical_centered(|ui| {
                                self.render_artwork(ui, &cover, 118.0, 59);
                                ui.add_space(8.0);
                                ui.label(
                                    RichText::new(artist)
                                        .size(13.0)
                                        .strong()
                                        .color(Color32::WHITE),
                                );
                                ui.label(
                                    RichText::new(format!(
                                        "{} álbumes · {} pistas",
                                        album_count.len(),
                                        tracks.len()
                                    ))
                                    .size(11.0)
                                    .color(TEXT_MUTED),
                                );
                            });
                        })
                        .response
                        .interact(Sense::click());
                    if resp.clicked() {
                        if only_cached {
                            self.navigate(Route::DownloadsArtistDetail(artist.clone()));
                        } else {
                            self.navigate(Route::ArtistDetail(artist.clone()));
                        }
                    }
                }
            });
            ui.add_space(10.0);
        }
        let _ = ctx;
    }

    fn render_artist_detail(&mut self, ui: &mut egui::Ui, ctx: &Context, artist: &str) {
        let mut tracks: Vec<Track> = self
            .tracks
            .iter()
            .filter(|t| {
                let name = if t.artist.trim().is_empty() {
                    "Artista desconocido"
                } else {
                    t.artist.as_str()
                };
                name == artist
            })
            .cloned()
            .collect();
        tracks.sort_by(|a, b| normalize_search(&a.title).cmp(&normalize_search(&b.title)));

        let mut album_groups: BTreeMap<String, Vec<Track>> = BTreeMap::new();
        for t in &tracks {
            let alb = if t.album.trim().is_empty() {
                "Sin álbum".to_string()
            } else {
                t.album.clone()
            };
            album_groups.entry(alb).or_default().push(t.clone());
        }
        for alb_tracks in album_groups.values_mut() {
            alb_tracks.sort_by(compare_album_tracks);
        }

        if ui
            .add(Button::new("← Volver a Artistas").fill(BG_CARD))
            .clicked()
        {
            self.navigate(Route::LibraryArtists);
            return;
        }
        ui.add_space(10.0);

        if let Some(cover) = tracks.first().cloned() {
            theme::card_frame().show(ui, |ui| {
                ui.horizontal(|ui| {
                    self.render_artwork(ui, &cover, 96.0, 48);
                    ui.add_space(14.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("ARTISTA")
                                .size(10.5)
                                .strong()
                                .color(ACCENT_BLUE_LIGHT),
                        );
                        ui.label(RichText::new(artist).size(24.0).strong().color(Color32::WHITE));
                        ui.label(
                            RichText::new(format!(
                                "{} álbumes · {} canciones",
                                album_groups.len(),
                                tracks.len()
                            ))
                            .size(12.0)
                            .color(TEXT_MUTED),
                        );
                        ui.add_space(8.0);
                        ui.horizontal(|ui| {
                            if ui
                                .add(
                                    Button::new(RichText::new("▶ Reproducir").strong().color(Color32::WHITE))
                                        .fill(ACCENT_BLUE),
                                )
                                .clicked()
                            {
                                self.play_list(tracks.clone(), 0, false, ctx);
                            }
                            if !self.offline_mode
                                && ui
                                    .add(
                                        Button::new(RichText::new("⬇ Descargar todo").color(ACCENT_GREEN))
                                            .fill(BG_HOVER),
                                    )
                                    .clicked()
                            {
                                self.download_tracks_to_cache(tracks.clone(), ctx);
                            }
                        });
                    });
                });
            });
        }

        // Discografía section (clickable albums!)
        ui.add_space(16.0);
        ui.label(
            RichText::new(format!("Discografía ({})", album_groups.len()))
                .size(16.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(8.0);

        let cols_count = ((ui.available_width() / 170.0).floor() as usize).clamp(2, 6);
        let albums_vec: Vec<(String, Vec<Track>)> = album_groups.into_iter().collect();
        for chunk in albums_vec.chunks(cols_count) {
            ui.columns(cols_count, |cols| {
                for (i, (alb_name, alb_tracks)) in chunk.iter().enumerate() {
                    let cover = alb_tracks
                        .iter()
                        .find(|t| t.artwork_url.is_some())
                        .unwrap_or(&alb_tracks[0])
                        .clone();
                    let resp = theme::card_frame()
                        .show(&mut cols[i], |ui| {
                            ui.vertical(|ui| {
                                self.render_artwork(ui, &cover, 120.0, 10);
                                ui.add_space(6.0);
                                ui.label(
                                    RichText::new(alb_name)
                                        .size(12.5)
                                        .strong()
                                        .color(Color32::WHITE),
                                );
                                ui.label(
                                    RichText::new(format!("{} pistas", alb_tracks.len()))
                                        .size(11.0)
                                        .color(TEXT_MUTED),
                                );
                            });
                        })
                        .response
                        .interact(Sense::click());
                    if resp.clicked() {
                        self.navigate(Route::AlbumDetail {
                            album: alb_name.clone(),
                            artist: Some(artist.to_string()),
                            from_artist: true,
                        });
                    }
                }
            });
            ui.add_space(8.0);
        }

        ui.add_space(12.0);
        ui.label(
            RichText::new("Todas las canciones")
                .size(16.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(8.0);
        self.render_track_table(ui, ctx, &tracks, false, false, Some(artist));
    }

    fn render_albums_catalog(&mut self, ui: &mut egui::Ui, ctx: &Context, only_cached: bool) {
        let q = normalize_search(self.search_query.trim());
        let mut groups: BTreeMap<String, Vec<Track>> = BTreeMap::new();
        for t in &self.tracks {
            if only_cached && !self.cached_ids.contains(&t.id) {
                continue;
            }
            let key = if t.album.trim().is_empty() {
                "Sin álbum".to_string()
            } else {
                t.album.clone()
            };
            if !q.is_empty()
                && !normalize_search(&key).contains(&q)
                && !normalize_search(&t.artist).contains(&q)
            {
                continue;
            }
            groups.entry(key).or_default().push(t.clone());
        }
        for v in groups.values_mut() {
            v.sort_by(compare_album_tracks);
        }

        ui.label(
            RichText::new(if only_cached {
                "Álbumes descargados"
            } else {
                "Álbumes"
            })
            .size(24.0)
            .strong()
            .color(Color32::WHITE),
        );
        ui.label(
            RichText::new(format!("{} álbumes", groups.len()))
                .size(12.5)
                .color(TEXT_MUTED),
        );
        ui.add_space(10.0);
        if only_cached {
            self.render_downloads_tabs(ui);
        } else {
            self.render_library_tabs(ui);
        }
        ui.add_space(12.0);

        let cols_count = ((ui.available_width() / 175.0).floor() as usize).clamp(2, 6);
        let items: Vec<(String, Vec<Track>)> = groups.into_iter().collect();

        for chunk in items.chunks(cols_count) {
            ui.columns(cols_count, |cols| {
                for (i, (alb_name, tracks)) in chunk.iter().enumerate() {
                    let cover = tracks
                        .iter()
                        .find(|t| t.artwork_url.is_some())
                        .unwrap_or(&tracks[0])
                        .clone();
                    let resp = theme::card_frame()
                        .show(&mut cols[i], |ui| {
                            ui.vertical(|ui| {
                                self.render_artwork(ui, &cover, 124.0, 10);
                                ui.add_space(6.0);
                                ui.label(
                                    RichText::new(alb_name)
                                        .size(12.5)
                                        .strong()
                                        .color(Color32::WHITE),
                                );
                                ui.label(
                                    RichText::new(&cover.artist).size(11.0).color(TEXT_MUTED),
                                );
                                ui.label(
                                    RichText::new(format!("{} canciones", tracks.len()))
                                        .size(10.5)
                                        .color(TEXT_DIM),
                                );
                            });
                        })
                        .response
                        .interact(Sense::click());
                    if resp.clicked() {
                        if only_cached {
                            self.navigate(Route::DownloadsAlbumDetail(alb_name.clone()));
                        } else {
                            self.navigate(Route::AlbumDetail {
                                album: alb_name.clone(),
                                artist: None,
                                from_artist: false,
                            });
                        }
                    }
                }
            });
            ui.add_space(10.0);
        }
        let _ = ctx;
    }

    fn render_album_detail(
        &mut self,
        ui: &mut egui::Ui,
        ctx: &Context,
        album: &str,
        artist_filter: Option<&str>,
        from_artist: bool,
    ) {
        let mut tracks: Vec<Track> = self
            .tracks
            .iter()
            .filter(|t| {
                let alb = if t.album.trim().is_empty() {
                    "Sin álbum"
                } else {
                    t.album.as_str()
                };
                if alb != album {
                    return false;
                }
                if let Some(af) = artist_filter {
                    let art = if t.artist.trim().is_empty() {
                        "Artista desconocido"
                    } else {
                        t.artist.as_str()
                    };
                    return art == af;
                }
                true
            })
            .cloned()
            .collect();
        // Always sort album tracks by Disc + Track Number (1, 2, 3...)
        tracks.sort_by(compare_album_tracks);

        if from_artist {
            if let Some(art) = artist_filter {
                if ui
                    .add(Button::new(format!("← Volver a {art}")).fill(BG_CARD))
                    .clicked()
                {
                    self.navigate(Route::ArtistDetail(art.to_string()));
                    return;
                }
            }
        } else if ui
            .add(Button::new("← Volver a Álbumes").fill(BG_CARD))
            .clicked()
        {
            self.navigate(Route::LibraryAlbums);
            return;
        }
        ui.add_space(10.0);

        if let Some(cover) = tracks.first().cloned() {
            let main_artist = artist_filter
                .map(|s| s.to_string())
                .unwrap_or_else(|| cover.artist.clone());
            theme::card_frame().show(ui, |ui| {
                ui.horizontal(|ui| {
                    self.render_artwork(ui, &cover, 108.0, 12);
                    ui.add_space(14.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("ÁLBUM · ORDENADO POR Nº DE PISTA")
                                .size(10.5)
                                .strong()
                                .color(ACCENT_BLUE_LIGHT),
                        );
                        ui.label(RichText::new(album).size(24.0).strong().color(Color32::WHITE));
                        ui.horizontal(|ui| {
                            if ui
                                .add(
                                    Button::new(
                                        RichText::new(&main_artist)
                                            .size(13.0)
                                            .strong()
                                            .color(ACCENT_BLUE_LIGHT),
                                    )
                                    .frame(false),
                                )
                                .clicked()
                            {
                                self.navigate(Route::ArtistDetail(main_artist.clone()));
                            }
                            ui.label(
                                RichText::new(format!("· {} canciones", tracks.len()))
                                    .size(12.5)
                                    .color(TEXT_MUTED),
                            );
                        });
                        ui.add_space(8.0);
                        ui.horizontal(|ui| {
                            if ui
                                .add(
                                    Button::new(RichText::new("▶ Reproducir").strong().color(Color32::WHITE))
                                        .fill(ACCENT_BLUE),
                                )
                                .clicked()
                            {
                                self.play_list(tracks.clone(), 0, false, ctx);
                            }
                            if ui.add(Button::new("⇄ Aleatorio").fill(BG_HOVER)).clicked() {
                                self.play_list(tracks.clone(), 0, true, ctx);
                            }
                            if !self.offline_mode
                                && ui
                                    .add(
                                        Button::new(RichText::new("⬇ Descargar álbum").color(ACCENT_GREEN))
                                            .fill(BG_HOVER),
                                    )
                                    .clicked()
                            {
                                self.download_tracks_to_cache(tracks.clone(), ctx);
                            }
                        });
                    });
                });
            });
        }

        ui.add_space(12.0);
        self.render_track_table(ui, ctx, &tracks, true, false, None);
    }

    fn render_downloads_tabs(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            let tabs = [
                ("Canciones", Route::DownloadsTracks),
                ("Por Artista", Route::DownloadsArtists),
                ("Por Álbum", Route::DownloadsAlbums),
            ];
            for (label, target) in tabs {
                let active = self.route == target;
                let fill = if active { ACCENT_GREEN } else { BG_CARD };
                let fg = if active { BG_DEEP } else { TEXT_MUTED };
                if ui
                    .add(Button::new(RichText::new(label).size(12.5).strong().color(fg)).fill(fill))
                    .clicked()
                {
                    self.navigate(target);
                }
            }
        });
    }

    fn render_downloads_view(
        &mut self,
        ui: &mut egui::Ui,
        ctx: &Context,
        artist_filter: Option<String>,
        album_filter: Option<String>,
    ) {
        let q = normalize_search(self.search_query.trim());
        let mut list: Vec<Track> = self
            .tracks
            .iter()
            .filter(|t| {
                if !self.cached_ids.contains(&t.id) {
                    return false;
                }
                if let Some(ref af) = artist_filter {
                    let art = if t.artist.is_empty() {
                        "Artista desconocido"
                    } else {
                        t.artist.as_str()
                    };
                    if art != af {
                        return false;
                    }
                }
                if let Some(ref al) = album_filter {
                    let alb = if t.album.is_empty() {
                        "Sin álbum"
                    } else {
                        t.album.as_str()
                    };
                    if alb != al {
                        return false;
                    }
                }
                if !q.is_empty() {
                    let hay = normalize_search(&format!("{} {} {}", t.title, t.artist, t.album));
                    if !hay.contains(&q) {
                        return false;
                    }
                }
                true
            })
            .cloned()
            .collect();

        if album_filter.is_some() {
            list.sort_by(compare_album_tracks);
        } else {
            list.sort_by(|a, b| normalize_search(&a.title).cmp(&normalize_search(&b.title)));
        }

        theme::card_frame().show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(
                        RichText::new("CACHÉ EN DISCO NATIVO · 0 KB DE TRÁFICO")
                            .size(10.5)
                            .strong()
                            .color(ACCENT_GREEN),
                    );
                    let heading = if let Some(ref a) = artist_filter {
                        format!("Descargadas · {a}")
                    } else if let Some(ref al) = album_filter {
                        format!("Descargadas · {al}")
                    } else {
                        "Descargadas".to_string()
                    };
                    ui.label(RichText::new(heading).size(24.0).strong().color(Color32::WHITE));
                    ui.label(
                        RichText::new(format!(
                            "{} canciones en disco · {}",
                            list.len(),
                            format_bytes(self.cache_bytes)
                        ))
                        .size(12.5)
                        .color(TEXT_MUTED),
                    );
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if !list.is_empty() {
                        if ui.add(Button::new("⇄ Aleatorio").fill(BG_HOVER)).clicked() {
                            self.play_list(list.clone(), 0, true, ctx);
                        }
                        if ui
                            .add(
                                Button::new(RichText::new("▶ Reproducir").strong().color(BG_DEEP))
                                    .fill(ACCENT_GREEN),
                            )
                            .clicked()
                        {
                            self.play_list(list.clone(), 0, false, ctx);
                        }
                    }
                });
            });
        });

        ui.add_space(10.0);
        self.render_downloads_tabs(ui);
        ui.add_space(12.0);

        if list.is_empty() {
            ui.label(
                RichText::new("Aún no tienes canciones guardadas en caché local. Reproduce cualquier pista o pulsa ⬇ en un álbum o canción.")
                    .color(TEXT_MUTED),
            );
        } else {
            self.render_track_table(ui, ctx, &list, album_filter.is_some(), true, None);
        }
    }

    fn render_favorites_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        let mut favs: Vec<Track> = self.tracks.iter().filter(|t| t.is_favorite).cloned().collect();
        favs.sort_by(|a, b| normalize_search(&a.title).cmp(&normalize_search(&b.title)));

        ui.horizontal(|ui| {
            ui.label(RichText::new("Favoritos").size(24.0).strong().color(Color32::WHITE));
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !favs.is_empty()
                    && ui
                        .add(
                            Button::new(RichText::new("▶ Reproducir").strong().color(Color32::WHITE))
                                .fill(ACCENT_BLUE),
                        )
                        .clicked()
                {
                    self.play_list(favs.clone(), 0, false, ctx);
                }
            });
        });
        ui.add_space(12.0);
        self.render_track_table(ui, ctx, &favs, false, false, None);
    }

    fn render_recent_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        let list: Vec<Track> = self.history.iter().map(|h| h.track.clone()).collect();
        ui.label(
            RichText::new("Escuchado recientemente")
                .size(24.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(12.0);
        self.render_track_table(ui, ctx, &list, false, false, None);
    }

    fn render_playlist_view(&mut self, ui: &mut egui::Ui, ctx: &Context, playlist_id: &str) {
        let Some(detail) = self.playlist_details.get(playlist_id).cloned() else {
            ui.horizontal(|ui| {
                ui.spinner();
                ui.label(RichText::new("Cargando playlist...").color(TEXT_MUTED));
            });
            return;
        };

        let tracks: Vec<Track> = detail.tracks.iter().map(|item| item.track.clone()).collect();
        theme::card_frame().show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(
                        RichText::new("PLAYLIST")
                            .size(10.5)
                            .strong()
                            .color(ACCENT_BLUE_LIGHT),
                    );
                    ui.label(
                        RichText::new(&detail.name)
                            .size(24.0)
                            .strong()
                            .color(Color32::WHITE),
                    );
                    if !detail.description.is_empty() {
                        ui.label(RichText::new(&detail.description).size(12.5).color(TEXT_MUTED));
                    }
                    ui.label(
                        RichText::new(format!("{} canciones", tracks.len()))
                            .size(12.0)
                            .color(TEXT_DIM),
                    );
                });
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if !tracks.is_empty() {
                        if !self.offline_mode
                            && ui
                                .add(
                                    Button::new(RichText::new("⬇ Descargar playlist").color(ACCENT_GREEN))
                                        .fill(BG_HOVER),
                                )
                                .clicked()
                        {
                            self.download_tracks_to_cache(tracks.clone(), ctx);
                        }
                        if ui
                            .add(
                                Button::new(RichText::new("▶ Reproducir").strong().color(Color32::WHITE))
                                    .fill(ACCENT_BLUE),
                            )
                            .clicked()
                        {
                            self.play_list(tracks.clone(), 0, false, ctx);
                        }
                    }
                });
            });
        });

        ui.add_space(12.0);
        self.render_track_table(ui, ctx, &tracks, false, false, None);
    }

    fn render_settings_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        ui.label(
            RichText::new("Ajustes y Caché Local")
                .size(24.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(12.0);

        theme::card_frame().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(
                RichText::new("Servidor conectado")
                    .size(14.5)
                    .strong()
                    .color(Color32::WHITE),
            );
            ui.add_space(6.0);
            let server = self
                .api
                .as_ref()
                .map(|a| a.base_url().to_string())
                .unwrap_or_else(|| self.server_url_input.clone());
            ui.label(RichText::new(format!("URL: {server}")).size(12.5).color(TEXT_MUTED));
            ui.label(
                RichText::new(format!("Usuario: {}", self.logged_in_user))
                    .size(12.5)
                    .color(TEXT_MUTED),
            );
            ui.label(
                RichText::new("Motor: 100% Rust nativo (egui + CoreAudio / Symphonia · Cero Chrome)")
                    .size(12.0)
                    .color(ACCENT_GREEN),
            );
        });

        ui.add_space(12.0);

        theme::card_frame().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(
                RichText::new("Caché local de audio en disco")
                    .size(14.5)
                    .strong()
                    .color(Color32::WHITE),
            );
            ui.add_space(6.0);
            ui.label(
                RichText::new(format!(
                    "Canciones en caché: {} · Espacio usado: {}",
                    self.cached_ids.len(),
                    format_bytes(self.cache_bytes)
                ))
                .size(13.0)
                .color(TEXT_MAIN),
            );
            ui.label(
                RichText::new(format!("Carpeta: {}", self.cache.audio_dir.display()))
                    .size(11.5)
                    .monospace()
                    .color(TEXT_DIM),
            );
            ui.add_space(10.0);
            ui.horizontal(|ui| {
                if ui
                    .add(
                        Button::new(RichText::new("Ver canciones descargadas").color(ACCENT_GREEN))
                            .fill(BG_HOVER),
                    )
                    .clicked()
                {
                    self.navigate(Route::DownloadsTracks);
                }
                if ui
                    .add(
                        Button::new(RichText::new("Vaciar caché de audio y portadas").color(DANGER))
                            .fill(Color32::from_rgba_unmultiplied(244, 63, 94, 24)),
                    )
                    .clicked()
                {
                    self.cache.clear_all_media_cache();
                    self.artwork_textures.clear();
                    self.artwork_missing.clear();
                    self.refresh_cache_index();
                    self.set_toast("Caché local vaciado correctamente.", false, true);
                }
            });
        });

        let _ = ctx;
    }

    fn render_track_table(
        &mut self,
        ui: &mut egui::Ui,
        ctx: &Context,
        tracks: &[Track],
        show_track_number: bool,
        allow_remove_cache: bool,
        artist_context: Option<&str>,
    ) {
        if tracks.is_empty() {
            ui.label(RichText::new("No hay canciones para mostrar.").color(TEXT_DIM));
            return;
        }

        let current_id = self.current_track().map(|t| t.id.clone());
        let is_playing = self.audio.snapshot().is_playing;

        let disc_set: HashSet<u32> = if show_track_number {
            tracks
                .iter()
                .map(|t| get_track_position(t).disc_number.unwrap_or(1))
                .collect()
        } else {
            HashSet::new()
        };
        let multi_disc = disc_set.len() > 1;
        let mut last_disc: Option<u32> = None;

        for (idx, track) in tracks.iter().enumerate() {
            let pos = get_track_position(track);
            if multi_disc {
                let d = pos.disc_number.unwrap_or(1);
                if last_disc != Some(d) {
                    last_disc = Some(d);
                    ui.add_space(6.0);
                    ui.label(
                        RichText::new(format!("◉  DISCO {d}"))
                            .size(11.0)
                            .strong()
                            .color(ACCENT_BLUE_LIGHT),
                    );
                    ui.add_space(4.0);
                }
            }

            let is_active = current_id.as_deref() == Some(track.id.as_str());
            let is_cached = self.cached_ids.contains(&track.id);
            let dl_progress = self.downloading_progress.get(&track.id).copied();

            let row_frame = if is_active {
                theme::active_card_frame()
            } else {
                Frame::new()
                    .fill(if idx % 2 == 0 {
                        Color32::from_rgba_unmultiplied(13, 20, 38, 170)
                    } else {
                        Color32::from_rgba_unmultiplied(13, 20, 38, 110)
                    })
                    .corner_radius(CornerRadius::same(10))
                    .inner_margin(Margin::symmetric(10, 7))
            };

            row_frame.show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    // Track # / Play button
                    let num_label = if is_active && is_playing {
                        "▶".to_string()
                    } else if show_track_number {
                        pos.track_number
                            .map(|n| n.to_string())
                            .unwrap_or_else(|| (idx + 1).to_string())
                    } else {
                        (idx + 1).to_string()
                    };

                    if ui
                        .add(
                            Button::new(
                                RichText::new(num_label)
                                    .size(12.0)
                                    .monospace()
                                    .color(if is_active { ACCENT_BLUE_BRIGHT } else { TEXT_DIM }),
                            )
                            .frame(false)
                            .min_size(Vec2::new(26.0, 26.0)),
                        )
                        .clicked()
                    {
                        if is_active {
                            self.audio.toggle_pause();
                        } else {
                            self.play_track_in_list(track, tracks, ctx);
                        }
                    }

                    // Cover thumbnail
                    self.render_artwork(ui, track, 36.0, 6);

                    // Title + Artist
                    let title_resp = ui
                        .vertical(|ui| {
                            ui.set_max_width((ui.available_width() * 0.45).max(160.0));
                            ui.label(
                                RichText::new(&track.title)
                                    .size(13.0)
                                    .strong()
                                    .color(if is_active { ACCENT_BLUE_LIGHT } else { TEXT_MAIN }),
                            );
                            if ui
                                .add(
                                    Button::new(
                                        RichText::new(if track.artist.is_empty() {
                                            "Artista desconocido"
                                        } else {
                                            &track.artist
                                        })
                                        .size(11.5)
                                        .color(TEXT_MUTED),
                                    )
                                    .frame(false),
                                )
                                .clicked()
                            {
                                let a = if track.artist.is_empty() {
                                    "Artista desconocido".to_string()
                                } else {
                                    track.artist.clone()
                                };
                                self.navigate(Route::ArtistDetail(a));
                            }
                        })
                        .response
                        .interact(Sense::click());
                    if title_resp.clicked() {
                        if is_active {
                            self.audio.toggle_pause();
                        } else {
                            self.play_track_in_list(track, tracks, ctx);
                        }
                    }

                    ui.add_space(8.0);

                    // Clickable Album column
                    let alb_label = if track.album.is_empty() {
                        "Sin álbum"
                    } else {
                        track.album.as_str()
                    };
                    if ui
                        .add(
                            Button::new(RichText::new(alb_label).size(12.0).color(TEXT_MUTED))
                                .frame(false),
                        )
                        .on_hover_text(format!("Ir al álbum {alb_label}"))
                        .clicked()
                    {
                        self.navigate(Route::AlbumDetail {
                            album: alb_label.to_string(),
                            artist: artist_context.map(|s| s.to_string()),
                            from_artist: artist_context.is_some(),
                        });
                    }

                    // Right controls: Duration, Favorite, Cache status / Download / Remove
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.label(
                            RichText::new(format_duration_ms(track.duration_ms))
                                .size(11.5)
                                .monospace()
                                .color(TEXT_DIM),
                        );

                        let heart_col = if track.is_favorite { ACCENT_GREEN } else { TEXT_DIM };
                        if ui
                            .add(Button::new(RichText::new("♥").size(14.0).color(heart_col)).frame(false))
                            .on_hover_text("Favorito")
                            .clicked()
                        {
                            self.toggle_favorite(track.id.clone(), ctx);
                        }

                        if let Some(pct) = dl_progress {
                            ui.label(
                                RichText::new(format!("{}%", (pct * 100.0).round() as u32))
                                    .size(11.0)
                                    .monospace()
                                    .color(ACCENT_BLUE_BRIGHT),
                            );
                        } else if is_cached {
                            if allow_remove_cache {
                                if ui
                                    .add(
                                        Button::new(RichText::new("🗑").size(12.5).color(DANGER))
                                            .frame(false),
                                    )
                                    .on_hover_text("Quitar del caché local")
                                    .clicked()
                                {
                                    if self.cache.remove_cached_audio(&track.id) {
                                        self.refresh_cache_index();
                                        self.set_toast(
                                            format!("«{}» quitada del caché local.", track.title),
                                            false,
                                            false,
                                        );
                                    }
                                }
                            }
                            ui.label(RichText::new("⚡").size(13.0).color(ACCENT_GREEN))
                                .on_hover_text("En caché local (0 KB de tráfico)");
                        } else if !self.offline_mode {
                            if ui
                                .add(
                                    Button::new(RichText::new("⬇").size(13.0).color(TEXT_MUTED))
                                        .frame(false),
                                )
                                .on_hover_text("Descargar al caché local")
                                .clicked()
                            {
                                self.download_tracks_to_cache(vec![track.clone()], ctx);
                            }
                        }
                    });
                });
            });
            ui.add_space(3.0);
        }
    }
}

impl eframe::App for BlackMusicApp {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        self.poll_background_events(ctx);
        self.handle_track_finished(ctx);
        self.handle_keyboard(ctx);

        // Keep scrubber smooth while playing without burning CPU when idle!
        let snap = self.audio.snapshot();
        if snap.is_playing || !self.downloading_progress.is_empty() || self.booting {
            ctx.request_repaint_after(std::time::Duration::from_millis(200));
        }

        if !self.authenticated {
            self.render_login_screen(ctx);
            return;
        }

        self.render_sidebar(ctx);
        self.render_top_bar(ctx);
        self.render_player_bar(ctx);
        self.render_main_content(ctx);
    }
}

fn decode_to_color_image(bytes: &[u8]) -> Result<ColorImage, String> {
    let img = image::load_from_memory(bytes).map_err(|e| e.to_string())?;
    let resized = img.thumbnail(360, 360).to_rgba8();
    let size = [resized.width() as usize, resized.height() as usize];
    Ok(ColorImage::from_rgba_unmultiplied(size, resized.as_raw()))
}
