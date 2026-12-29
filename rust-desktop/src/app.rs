use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use egui::{
    pos2, vec2, Align, Color32, ColorImage, Context, CornerRadius, CursorIcon, FontId, Frame,
    Image, Label, Layout, Margin, RichText, ScrollArea, Sense, Stroke, TextureHandle,
    TextureOptions, Vec2,
};
use rand::seq::SliceRandom;

use crate::api::ApiClient;
use crate::audio::AudioEngine;
use crate::cache::{format_bytes, format_duration_ms, format_duration_secs, DiskCache};
use crate::icons::{paint_equalizer, paint_icon, paint_saenz_emblem, Icon};
use crate::models::{
    HistoryItem, LibraryStats, OfflineSnapshot, Playlist, PlaylistDetail, RepeatMode, SyncStatus,
    Track,
};
use crate::theme::{
    self, ACCENT_BLUE, ACCENT_BLUE_BRIGHT, ACCENT_BLUE_LIGHT, ACCENT_GREEN, AMBER, BG_CARD,
    BG_CARD_SOFT, BG_DEEP, BG_HOVER, BG_SIDEBAR, BORDER_SUBTLE, DANGER, TEXT_DIM, TEXT_MAIN,
    TEXT_MUTED,
};
use crate::track_order::{compare_album_tracks, get_track_position, normalize_search};
use crate::widgets;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Route {
    Home,
    LibraryAll,
    LibraryArtists,
    ArtistDetail(String),
    AlbumDetail {
        album: String,
        artist: Option<String>,
        from_artist: bool,
    },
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

    route: Route,
    nav_history: Vec<Route>,
    search_query: String,
    now_playing_open: bool,

    tracks: Vec<Track>,
    playlists: Vec<Playlist>,
    playlist_details: HashMap<String, PlaylistDetail>,
    history: Vec<HistoryItem>,
    stats: LibraryStats,
    loading_library: bool,
    syncing_drive: bool,

    cached_ids: HashSet<String>,
    cache_bytes: u64,
    downloading_progress: HashMap<String, f32>,

    artwork_textures: HashMap<String, TextureHandle>,
    artwork_pending: HashSet<String>,
    artwork_missing: HashSet<String>,

    queue: Vec<Track>,
    current_index: Option<usize>,
    play_request_seq: u64,
    shuffle: bool,
    repeat: RepeatMode,
    volume: f32,
    muted: bool,
    prev_volume: f32,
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
            muted: false,
            prev_volume: 0.85,
            last_finished_counter: 0,
            loading_track_id: None,
            scrubbing_secs: None,
            toast: None,
        };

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
            self.set_toast(
                "Modo sin conexión activo · Reproduciendo desde caché local.",
                false,
                true,
            );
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

    fn toggle_mute(&mut self) {
        if self.muted {
            self.muted = false;
            self.volume = self.prev_volume.max(0.1);
            self.audio.set_volume(self.volume);
        } else {
            self.prev_volume = self.volume;
            self.muted = true;
            self.volume = 0.0;
            self.audio.set_volume(0.0);
        }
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

        if let Some(local_path) = self.cache.find_valid_cached_audio(&track.id, track.size_bytes) {
            self.loading_track_id = None;
            self.audio.play_file(local_path, fallback_secs);
            if let Some(api) = self.api.clone() {
                let tid = track.id.clone();
                let dur = track.duration_ms;
                thread::spawn(move || api.record_play(&tid, dur));
            }
            return;
        }
        // If a truncated cached file was purged above, immediately sync cached_ids
        self.refresh_cache_index();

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
        if self.artwork_pending.len() >= 4 {
            return;
        }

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
                BgEvent::SessionNeedsLogin {
                    message,
                    can_offline,
                } => {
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
                    self.cache.purge_truncated_files(&self.tracks);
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

    /// Renders GPU-rounded album/artist artwork (circular or soft rounded corners).
    fn render_artwork(&mut self, ui: &mut egui::Ui, track: &Track, size: f32, rounding: u8) -> egui::Rect {
        self.request_artwork(track, ui.ctx());
        let cr = CornerRadius::same(rounding);

        if let Some(tex) = self.artwork_textures.get(&track.id).cloned() {
            let resp = ui.add(
                Image::new(&tex)
                    .fit_to_exact_size(Vec2::splat(size))
                    .corner_radius(cr),
            );
            ui.painter().rect_stroke(
                resp.rect,
                cr,
                Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(255, 255, 255, 24)),
                egui::StrokeKind::Inside,
            );
            resp.rect
        } else {
            let (rect, _) = ui.allocate_exact_size(Vec2::splat(size), Sense::hover());
            let bg = theme::seed_color(&format!("{}-{}", track.artist, track.album));
            ui.painter().rect_filled(rect, cr, bg);
            // Subtle top-left highlight sheen
            ui.painter().circle_filled(
                pos2(rect.left() + size * 0.25, rect.top() + size * 0.25),
                size * 0.36,
                Color32::from_rgba_unmultiplied(255, 255, 255, 16),
            );
            ui.painter().rect_stroke(
                rect,
                cr,
                Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(255, 255, 255, 28)),
                egui::StrokeKind::Inside,
            );
            let icon_rect = egui::Rect::from_center_size(rect.center(), Vec2::splat(size * 0.42));
            paint_icon(
                ui.painter(),
                icon_rect,
                Icon::Disc,
                Color32::from_rgba_unmultiplied(255, 255, 255, 170),
            );
            rect
        }
    }

    /// Draws an Apple Music / Spotify style media card with hover elevation + floating Play button.
    /// Returns `(card_clicked, play_clicked)`.
    fn render_media_card(
        &mut self,
        ui: &mut egui::Ui,
        cover: &Track,
        title: &str,
        subtitle: &str,
        meta: Option<&str>,
        circular: bool,
        accent: Color32,
    ) -> (bool, bool) {
        let card_w = ui.available_width();
        let img_size = (card_w - 24.0).clamp(108.0, 176.0);
        let rounding = if circular { (img_size * 0.5).min(120.0) as u8 } else { 12 };

        let card_id = ui.make_persistent_id(format!("card_{}_{}_{}", title, subtitle, circular));
        let prev_hovered = ui.ctx().data(|d| d.get_temp::<bool>(card_id).unwrap_or(false));

        let fill = if prev_hovered { BG_HOVER } else { BG_CARD_SOFT };
        let border = if prev_hovered {
            Color32::from_rgba_unmultiplied(accent.r(), accent.g(), accent.b(), 115)
        } else {
            BORDER_SUBTLE
        };

        let mut play_clicked = false;
        let frame_resp = Frame::new()
            .fill(fill)
            .stroke(Stroke::new(1.0_f32, border))
            .corner_radius(CornerRadius::same(16))
            .inner_margin(Margin::same(12))
            .show(ui, |ui| {
                ui.set_width((card_w - 24.0).max(108.0));
                let mut art_rect = egui::Rect::NOTHING;
                if circular {
                    ui.vertical_centered(|ui| {
                        art_rect = self.render_artwork(ui, cover, img_size, rounding);
                    });
                } else {
                    art_rect = self.render_artwork(ui, cover, img_size, rounding);
                }

                // Floating Play button on bottom-right corner of artwork when card is hovered!
                if prev_hovered {
                    let btn_size = 38.0;
                    let btn_center = pos2(art_rect.right() - 24.0, art_rect.bottom() - 24.0);
                    let btn_rect = egui::Rect::from_center_size(btn_center, Vec2::splat(btn_size));
                    let btn_resp = ui
                        .interact(btn_rect, card_id.with("play"), Sense::click())
                        .on_hover_cursor(CursorIcon::PointingHand);
                    let r = if btn_resp.hovered() { 20.5 } else { 19.0 };
                    ui.painter().circle_filled(
                        btn_center,
                        r + 3.0,
                        Color32::from_rgba_unmultiplied(0, 0, 0, 110),
                    );
                    ui.painter().circle_filled(btn_center, r, accent);
                    let icon_col = if accent == ACCENT_GREEN { BG_DEEP } else { Color32::WHITE };
                    paint_icon(
                        ui.painter(),
                        egui::Rect::from_center_size(btn_center + vec2(1.5, 0.0), Vec2::splat(16.0)),
                        Icon::Play,
                        icon_col,
                    );
                    if btn_resp.clicked() {
                        play_clicked = true;
                    }
                }

                ui.add_space(9.0);
                if circular {
                    ui.vertical_centered(|ui| {
                        ui.add(
                            Label::new(
                                RichText::new(title)
                                    .size(13.5)
                                    .strong()
                                    .color(Color32::WHITE),
                            )
                            .truncate(),
                        );
                        ui.add(
                            Label::new(RichText::new(subtitle).size(11.5).color(TEXT_MUTED))
                                .truncate(),
                        );
                    });
                } else {
                    ui.add(
                        Label::new(
                            RichText::new(title)
                                .size(13.5)
                                .strong()
                                .color(Color32::WHITE),
                        )
                        .truncate(),
                    );
                    ui.add(
                        Label::new(RichText::new(subtitle).size(11.5).color(TEXT_MUTED))
                            .truncate(),
                    );
                    if let Some(m) = meta {
                        ui.add(
                            Label::new(RichText::new(m).size(10.5).color(TEXT_DIM)).truncate(),
                        );
                    }
                }
            })
            .response;

        let click_resp = ui
            .interact(frame_resp.rect, card_id.with("click"), Sense::click())
            .on_hover_cursor(CursorIcon::PointingHand);
        let now_hovered = ui.rect_contains_pointer(frame_resp.rect);
        ui.ctx().data_mut(|d| d.insert_temp(card_id, now_hovered));

        (click_resp.clicked() && !play_clicked, play_clicked)
    }

    fn render_login_screen(&mut self, ctx: &Context) {
        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG_DEEP))
            .show(ctx, |ui| {
                // Soft ambient Deep Space halos
                let full = ui.max_rect();
                ui.painter().circle_filled(
                    pos2(full.left() + full.width() * 0.25, full.top() + full.height() * 0.2),
                    240.0,
                    Color32::from_rgba_unmultiplied(0, 102, 255, 18),
                );
                ui.painter().circle_filled(
                    pos2(full.right() - full.width() * 0.22, full.bottom() - full.height() * 0.2),
                    220.0,
                    Color32::from_rgba_unmultiplied(0, 255, 102, 12),
                );

                let top_pad = ((ui.available_height() - 470.0) * 0.42).max(28.0);
                ui.vertical_centered(|ui| {
                    ui.add_space(top_pad);
                    Frame::new()
                        .fill(Color32::from_rgb(11, 17, 34))
                        .stroke(Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(0, 102, 255, 70)))
                        .corner_radius(CornerRadius::same(22))
                        .inner_margin(Margin::same(32))
                        .show(ui, |ui| {
                            ui.set_width(370.0);
                            ui.vertical_centered(|ui| {
                                let (logo_r, _) = ui.allocate_exact_size(Vec2::splat(56.0), Sense::hover());
                                paint_saenz_emblem(ui.painter(), logo_r);
                                ui.add_space(12.0);
                                ui.label(
                                    RichText::new("Black Music")
                                        .size(25.0)
                                        .strong()
                                        .color(Color32::WHITE),
                                );
                                ui.add_space(2.0);
                                ui.label(
                                    RichText::new("Reproductor nativo en Rust · Cero Chrome")
                                        .size(12.0)
                                        .color(ACCENT_GREEN),
                                );
                            });

                            ui.add_space(22.0);

                            if self.booting {
                                ui.vertical_centered(|ui| {
                                    ui.spinner();
                                    ui.add_space(10.0);
                                    ui.label(
                                        RichText::new("Restaurando sesión privada (30 días)...")
                                            .size(13.0)
                                            .color(TEXT_MUTED),
                                    );
                                });
                                return;
                            }

                            let field_w = 346.0;
                            ui.label(RichText::new("Servidor").size(12.0).color(TEXT_MUTED));
                            ui.add_space(3.0);
                            ui.add_sized(
                                [field_w, 36.0],
                                egui::TextEdit::singleline(&mut self.server_url_input)
                                    .margin(Margin::symmetric(12, 8))
                                    .hint_text("https://tu-dominio.com"),
                            );

                            ui.add_space(12.0);
                            ui.label(RichText::new("Usuario").size(12.0).color(TEXT_MUTED));
                            ui.add_space(3.0);
                            ui.add_sized(
                                [field_w, 36.0],
                                egui::TextEdit::singleline(&mut self.username_input)
                                    .margin(Margin::symmetric(12, 8))
                                    .hint_text("usuario@dominio.com"),
                            );

                            ui.add_space(12.0);
                            ui.label(RichText::new("Contraseña").size(12.0).color(TEXT_MUTED));
                            ui.add_space(3.0);
                            let pass_resp = ui.add_sized(
                                [field_w, 36.0],
                                egui::TextEdit::singleline(&mut self.password_input)
                                    .password(true)
                                    .margin(Margin::symmetric(12, 8))
                                    .hint_text("••••••••••••"),
                            );
                            if pass_resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter)) {
                                self.start_login(ctx);
                            }

                            ui.add_space(12.0);
                            ui.checkbox(
                                &mut self.remember_me_input,
                                RichText::new("Recordar sesión por 30 días")
                                    .size(12.5)
                                    .color(TEXT_MAIN),
                            );

                            if let Some(ref err) = self.auth_error {
                                ui.add_space(10.0);
                                Frame::new()
                                    .fill(Color32::from_rgba_unmultiplied(244, 63, 94, 26))
                                    .stroke(Stroke::new(1.0_f32, DANGER))
                                    .corner_radius(CornerRadius::same(10))
                                    .inner_margin(Margin::same(10))
                                    .show(ui, |ui| {
                                        ui.label(
                                            RichText::new(err)
                                                .size(12.0)
                                                .color(Color32::from_rgb(254, 205, 211)),
                                        );
                                    });
                            }

                            ui.add_space(18.0);
                            let label = if self.auth_busy {
                                "Conectando..."
                            } else {
                                "Iniciar sesión"
                            };
                            if !self.auth_busy
                                && widgets::pill_button(
                                    ui,
                                    None,
                                    label,
                                    ACCENT_BLUE,
                                    ACCENT_BLUE_BRIGHT,
                                    Color32::WHITE,
                                    None,
                                    40.0,
                                )
                                .clicked()
                            {
                                self.start_login(ctx);
                            } else if self.auth_busy {
                                ui.horizontal(|ui| {
                                    ui.spinner();
                                    ui.label(RichText::new("Conectando...").color(TEXT_MUTED));
                                });
                            }

                            if self.has_offline_snapshot {
                                ui.add_space(10.0);
                                if widgets::pill_button(
                                    ui,
                                    Some(Icon::WifiOff),
                                    "Abrir en Modo Sin Conexión",
                                    BG_CARD,
                                    BG_HOVER,
                                    ACCENT_GREEN,
                                    Some(Color32::from_rgba_unmultiplied(0, 255, 102, 70)),
                                    36.0,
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
            .exact_width(236.0)
            .resizable(false)
            .frame(
                Frame::new()
                    .fill(BG_SIDEBAR)
                    .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                    .inner_margin(Margin::symmetric(12, 16)),
            )
            .show(ctx, |ui| {
                // Brand Header
                ui.horizontal(|ui| {
                    let (logo_r, _) = ui.allocate_exact_size(Vec2::splat(36.0), Sense::hover());
                    paint_saenz_emblem(ui.painter(), logo_r);
                    ui.add_space(4.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("Black Music")
                                .size(15.5)
                                .strong()
                                .color(Color32::WHITE),
                        );
                        ui.label(
                            RichText::new("NATIVO · MACOS")
                                .size(9.5)
                                .strong()
                                .color(ACCENT_GREEN),
                        );
                    });
                });

                ui.add_space(18.0);
                ui.label(
                    RichText::new("  DESCUBRIR")
                        .size(10.0)
                        .strong()
                        .color(TEXT_DIM),
                );
                ui.add_space(4.0);

                if widgets::sidebar_nav_item(
                    ui,
                    Icon::Home,
                    "Inicio",
                    self.is_nav_active(&Route::Home),
                    ACCENT_BLUE_BRIGHT,
                    None,
                )
                .clicked()
                {
                    self.now_playing_open = false;
                    self.navigate(Route::Home);
                }

                if widgets::sidebar_nav_item(
                    ui,
                    Icon::Library,
                    "Biblioteca",
                    self.is_nav_active(&Route::LibraryAll),
                    ACCENT_BLUE_BRIGHT,
                    None,
                )
                .clicked()
                {
                    self.now_playing_open = false;
                    self.navigate(Route::LibraryAll);
                }

                if widgets::sidebar_nav_item(
                    ui,
                    Icon::Heart,
                    "Favoritos",
                    self.is_nav_active(&Route::Favorites),
                    ACCENT_BLUE_BRIGHT,
                    (fav_count > 0).then_some((fav_count, ACCENT_BLUE_LIGHT)),
                )
                .clicked()
                {
                    self.now_playing_open = false;
                    self.navigate(Route::Favorites);
                }

                if widgets::sidebar_nav_item(
                    ui,
                    Icon::Download,
                    "Descargadas",
                    self.is_nav_active(&Route::DownloadsTracks),
                    ACCENT_GREEN,
                    (downloaded_count > 0).then_some((downloaded_count, ACCENT_GREEN)),
                )
                .clicked()
                {
                    self.now_playing_open = false;
                    self.navigate(Route::DownloadsTracks);
                }

                if widgets::sidebar_nav_item(
                    ui,
                    Icon::Clock,
                    "Recientes",
                    self.is_nav_active(&Route::Recent),
                    ACCENT_BLUE_BRIGHT,
                    None,
                )
                .clicked()
                {
                    self.now_playing_open = false;
                    self.navigate(Route::Recent);
                }

                if widgets::sidebar_nav_item(
                    ui,
                    Icon::Settings,
                    "Ajustes y Caché",
                    self.is_nav_active(&Route::Settings),
                    ACCENT_BLUE_BRIGHT,
                    None,
                )
                .clicked()
                {
                    self.now_playing_open = false;
                    self.navigate(Route::Settings);
                }

                ui.add_space(14.0);
                let sep_r = ui.allocate_space(vec2(ui.available_width(), 1.0)).1;
                ui.painter().line_segment(
                    [sep_r.left_center(), sep_r.right_center()],
                    Stroke::new(1.0_f32, BORDER_SUBTLE),
                );
                ui.add_space(10.0);

                ui.label(
                    RichText::new("  PLAYLISTS")
                        .size(10.0)
                        .strong()
                        .color(TEXT_DIM),
                );
                ui.add_space(6.0);

                let playlists_clone = self.playlists.clone();
                let avail_h = (ui.available_height() - 62.0).max(50.0);
                ScrollArea::vertical().max_height(avail_h).show(ui, |ui| {
                    if playlists_clone.is_empty() {
                        ui.label(
                            RichText::new("  Sin playlists aún")
                                .size(12.0)
                                .color(TEXT_DIM),
                        );
                    } else {
                        for pl in playlists_clone {
                            let is_active = self.route == Route::Playlist(pl.id.clone());
                            let pl_color = theme::parse_hex_color(&pl.cover_color);
                            let (rect, resp) = ui.allocate_exact_size(
                                vec2(ui.available_width(), 30.0),
                                Sense::click(),
                            );
                            let resp = resp.on_hover_cursor(CursorIcon::PointingHand);
                            let bg = if is_active {
                                BG_HOVER
                            } else if resp.hovered() {
                                Color32::from_rgba_unmultiplied(255, 255, 255, 8)
                            } else {
                                Color32::TRANSPARENT
                            };
                            ui.painter().rect_filled(rect, CornerRadius::same(8), bg);
                            ui.painter()
                                .circle_filled(pos2(rect.left() + 14.0, rect.center().y), 4.0, pl_color);

                            let name_col = if is_active || resp.hovered() {
                                Color32::WHITE
                            } else {
                                TEXT_MUTED
                            };
                            let mut text_rect = rect;
                            text_rect.min.x += 26.0;
                            text_rect.max.x -= 30.0;
                            ui.allocate_new_ui(egui::UiBuilder::new().max_rect(text_rect), |ui| {
                                ui.with_layout(Layout::left_to_right(Align::Center), |ui| {
                                    ui.add(
                                        Label::new(RichText::new(&pl.name).size(12.5).color(name_col))
                                            .truncate(),
                                    );
                                });
                            });
                            ui.painter().text(
                                pos2(rect.right() - 10.0, rect.center().y),
                                egui::Align2::RIGHT_CENTER,
                                pl.track_count.to_string(),
                                FontId::monospace(10.5),
                                TEXT_DIM,
                            );

                            if resp.clicked() {
                                self.now_playing_open = false;
                                self.navigate(Route::Playlist(pl.id));
                            }
                        }
                    }
                });

                // Account footer
                ui.with_layout(Layout::bottom_up(Align::LEFT), |ui| {
                    Frame::new()
                        .fill(BG_CARD)
                        .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                        .corner_radius(CornerRadius::same(12))
                        .inner_margin(Margin::symmetric(10, 8))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                let initials: String = self
                                    .logged_in_user
                                    .chars()
                                    .take(2)
                                    .collect::<String>()
                                    .to_uppercase();
                                let (av, _) = ui.allocate_exact_size(Vec2::splat(28.0), Sense::hover());
                                ui.painter().rect_filled(
                                    av,
                                    CornerRadius::same(8),
                                    Color32::from_rgba_unmultiplied(0, 102, 255, 45),
                                );
                                ui.painter().text(
                                    av.center(),
                                    egui::Align2::CENTER_CENTER,
                                    initials,
                                    FontId::monospace(11.0),
                                    ACCENT_BLUE_LIGHT,
                                );

                                ui.vertical(|ui| {
                                    ui.set_max_width(122.0);
                                    ui.add(
                                        Label::new(
                                            RichText::new(&self.logged_in_user)
                                                .size(11.5)
                                                .strong()
                                                .color(TEXT_MAIN),
                                        )
                                        .truncate(),
                                    );
                                    ui.label(
                                        RichText::new(if self.offline_mode {
                                            "Modo Offline"
                                        } else {
                                            "Sesión privada"
                                        })
                                        .size(10.0)
                                        .color(if self.offline_mode { AMBER } else { TEXT_DIM }),
                                    );
                                });

                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    if widgets::icon_button(
                                        ui,
                                        Icon::Logout,
                                        15.0,
                                        28.0,
                                        TEXT_MUTED,
                                        DANGER,
                                        "Cerrar sesión",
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
            .exact_height(56.0)
            .frame(
                Frame::new()
                    .fill(BG_DEEP)
                    .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                    .inner_margin(Margin::symmetric(18, 10)),
            )
            .show(ctx, |ui| {
                ui.horizontal_centered(|ui| {
                    let can_back = !self.nav_history.is_empty() || self.route != Route::Home;
                    if widgets::icon_button(
                        ui,
                        Icon::ChevronLeft,
                        16.0,
                        32.0,
                        if can_back { TEXT_MAIN } else { TEXT_DIM },
                        if can_back { Color32::WHITE } else { TEXT_DIM },
                        "Atrás",
                    )
                    .clicked()
                        && can_back
                    {
                        self.now_playing_open = false;
                        self.go_back();
                    }

                    ui.add_space(6.0);
                    let search_w = (ui.available_width() * 0.42).clamp(240.0, 380.0);
                    if widgets::search_bar(ui, &mut self.search_query, search_w)
                        && !self.search_query.trim().is_empty()
                        && matches!(self.route, Route::Home | Route::Settings)
                    {
                        self.navigate(Route::LibraryAll);
                    }

                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if self.offline_mode {
                            Frame::new()
                                .fill(Color32::from_rgba_unmultiplied(245, 158, 11, 26))
                                .stroke(Stroke::new(1.0_f32, AMBER))
                                .corner_radius(CornerRadius::same(14))
                                .inner_margin(Margin::symmetric(10, 4))
                                .show(ui, |ui| {
                                    ui.horizontal(|ui| {
                                        let (ir, _) = ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                                        paint_icon(ui.painter(), ir, Icon::WifiOff, AMBER);
                                        ui.label(
                                            RichText::new("Sin conexión")
                                                .size(11.5)
                                                .strong()
                                                .color(AMBER),
                                        );
                                    });
                                });
                        } else {
                            let sync_lbl = if self.syncing_drive {
                                "Sincronizando..."
                            } else {
                                "Sincronizar"
                            };
                            if !self.syncing_drive
                                && widgets::pill_button(
                                    ui,
                                    Some(Icon::Refresh),
                                    sync_lbl,
                                    BG_CARD,
                                    BG_HOVER,
                                    ACCENT_BLUE_LIGHT,
                                    Some(BORDER_SUBTLE),
                                    30.0,
                                )
                                .clicked()
                            {
                                self.start_drive_sync(ctx);
                            } else if self.syncing_drive {
                                ui.horizontal(|ui| {
                                    ui.spinner();
                                    ui.label(
                                        RichText::new("Sincronizando Drive...")
                                            .size(12.0)
                                            .color(ACCENT_BLUE_LIGHT),
                                    );
                                });
                            }

                            if !self.loading_library
                                && widgets::pill_button(
                                    ui,
                                    None,
                                    "Recargar",
                                    BG_CARD,
                                    BG_HOVER,
                                    TEXT_MUTED,
                                    Some(BORDER_SUBTLE),
                                    30.0,
                                )
                                .clicked()
                            {
                                self.trigger_library_refresh(ctx);
                            }
                        }

                        if !self.downloading_progress.is_empty() {
                            Frame::new()
                                .fill(Color32::from_rgba_unmultiplied(0, 255, 102, 20))
                                .stroke(Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(0, 255, 102, 80)))
                                .corner_radius(CornerRadius::same(14))
                                .inner_margin(Margin::symmetric(10, 4))
                                .show(ui, |ui| {
                                    ui.label(
                                        RichText::new(format!(
                                            "Descargando ({})",
                                            self.downloading_progress.len()
                                        ))
                                        .size(11.5)
                                        .strong()
                                        .color(ACCENT_GREEN),
                                    );
                                });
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
                    .inner_margin(Margin::symmetric(18, 10)),
            )
            .show(ctx, |ui| {
                let total_w = ui.available_width();
                let left_w = (total_w * 0.29).clamp(220.0, 340.0);
                let right_w = (total_w * 0.23).clamp(185.0, 260.0);
                let center_w = (total_w - left_w - right_w - 24.0).max(260.0);

                ui.horizontal_centered(|ui| {
                    // Left: Artwork + Title/Artist + Favorite
                    ui.allocate_ui_with_layout(
                        Vec2::new(left_w, 62.0),
                        Layout::left_to_right(Align::Center),
                        |ui| {
                            if let Some(ref track) = current {
                                let info_resp = ui
                                    .horizontal(|ui| {
                                        self.render_artwork(ui, track, 52.0, 9);
                                        ui.add_space(6.0);
                                        ui.vertical(|ui| {
                                            ui.set_max_width((left_w - 102.0).max(100.0));
                                            ui.add(
                                                Label::new(
                                                    RichText::new(&track.title)
                                                        .size(13.0)
                                                        .strong()
                                                        .color(Color32::WHITE),
                                                )
                                                .truncate(),
                                            );
                                            let subtitle = if track.album.is_empty() {
                                                track.artist.clone()
                                            } else {
                                                format!("{} · {}", track.artist, track.album)
                                            };
                                            ui.add(
                                                Label::new(
                                                    RichText::new(subtitle)
                                                        .size(11.5)
                                                        .color(TEXT_MUTED),
                                                )
                                                .truncate(),
                                            );
                                            if self.cached_ids.contains(&track.id) {
                                                ui.horizontal(|ui| {
                                                    let (br, _) = ui.allocate_exact_size(Vec2::splat(10.0), Sense::hover());
                                                    paint_icon(ui.painter(), br, Icon::Bolt, ACCENT_GREEN);
                                                    ui.label(
                                                        RichText::new("En caché local")
                                                            .size(10.0)
                                                            .color(ACCENT_GREEN),
                                                    );
                                                });
                                            }
                                        });
                                    })
                                    .response
                                    .interact(Sense::click())
                                    .on_hover_cursor(CursorIcon::PointingHand);
                                if info_resp.clicked() {
                                    self.now_playing_open = true;
                                }

                                let heart_ic = if track.is_favorite {
                                    Icon::HeartFilled
                                } else {
                                    Icon::Heart
                                };
                                let heart_col = if track.is_favorite { ACCENT_GREEN } else { TEXT_MUTED };
                                if widgets::icon_button(
                                    ui,
                                    heart_ic,
                                    16.0,
                                    30.0,
                                    heart_col,
                                    if track.is_favorite { ACCENT_GREEN } else { Color32::WHITE },
                                    "Favorito",
                                )
                                .clicked()
                                {
                                    self.toggle_favorite(track.id.clone(), ctx);
                                }
                            } else {
                                ui.horizontal(|ui| {
                                    let (r, _) = ui.allocate_exact_size(Vec2::splat(48.0), Sense::hover());
                                    ui.painter().rect_filled(r, CornerRadius::same(9), BG_CARD);
                                    paint_icon(
                                        ui.painter(),
                                        egui::Rect::from_center_size(r.center(), Vec2::splat(20.0)),
                                        Icon::Disc,
                                        TEXT_DIM,
                                    );
                                    ui.add_space(4.0);
                                    ui.vertical(|ui| {
                                        ui.label(
                                            RichText::new("Nada en reproducción")
                                                .size(12.5)
                                                .strong()
                                                .color(TEXT_MUTED),
                                        );
                                        ui.label(
                                            RichText::new("Elige una pista de tu biblioteca")
                                                .size(11.0)
                                                .color(TEXT_DIM),
                                        );
                                    });
                                });
                            }
                        },
                    );

                    // Center: Crisp vector transport + lightsaber progress bar
                    ui.allocate_ui_with_layout(
                        Vec2::new(center_w, 64.0),
                        Layout::top_down(Align::Center),
                        |ui| {
                            ui.horizontal(|ui| {
                                let sh_col = if self.shuffle { ACCENT_GREEN } else { TEXT_MUTED };
                                if widgets::icon_button(
                                    ui,
                                    Icon::Shuffle,
                                    15.0,
                                    28.0,
                                    sh_col,
                                    Color32::WHITE,
                                    "Aleatorio",
                                )
                                .clicked()
                                {
                                    self.shuffle = !self.shuffle;
                                }
                                ui.add_space(4.0);
                                if widgets::icon_button(
                                    ui,
                                    Icon::SkipBack,
                                    17.0,
                                    30.0,
                                    TEXT_MAIN,
                                    Color32::WHITE,
                                    "Anterior",
                                )
                                .clicked()
                                {
                                    self.prev_track(ctx);
                                }
                                ui.add_space(4.0);
                                if widgets::play_circle_button(
                                    ui,
                                    36.0,
                                    snap.is_playing,
                                    is_loading,
                                    ACCENT_BLUE,
                                    Color32::WHITE,
                                )
                                .clicked()
                                {
                                    self.audio.toggle_pause();
                                }
                                ui.add_space(4.0);
                                if widgets::icon_button(
                                    ui,
                                    Icon::SkipForward,
                                    17.0,
                                    30.0,
                                    TEXT_MAIN,
                                    Color32::WHITE,
                                    "Siguiente",
                                )
                                .clicked()
                                {
                                    self.next_track(ctx);
                                }
                                ui.add_space(4.0);
                                let (rep_ic, rep_col) = match self.repeat {
                                    RepeatMode::Off => (Icon::Repeat, TEXT_MUTED),
                                    RepeatMode::All => (Icon::Repeat, ACCENT_GREEN),
                                    RepeatMode::One => (Icon::RepeatOne, ACCENT_GREEN),
                                };
                                if widgets::icon_button(
                                    ui,
                                    rep_ic,
                                    15.0,
                                    28.0,
                                    rep_col,
                                    Color32::WHITE,
                                    "Repetir",
                                )
                                .clicked()
                                {
                                    self.repeat = match self.repeat {
                                        RepeatMode::Off => RepeatMode::All,
                                        RepeatMode::All => RepeatMode::One,
                                        RepeatMode::One => RepeatMode::Off,
                                    };
                                }
                            });

                            let dur = snap.duration_secs.max(0.0);
                            let pos = self.scrubbing_secs.unwrap_or(snap.position_secs);
                            ui.horizontal(|ui| {
                                ui.label(
                                    RichText::new(format_duration_secs(pos))
                                        .size(10.5)
                                        .monospace()
                                        .color(TEXT_MUTED),
                                );
                                let bar_w = (center_w - 96.0).max(120.0);
                                let (changed, new_pos, dragging, stopped) =
                                    widgets::lightsaber_bar(ui, bar_w, pos, dur.max(1.0), dur > 0.0, 4.0);
                                if dragging {
                                    self.scrubbing_secs = Some(new_pos);
                                }
                                if stopped || (changed && !dragging) {
                                    self.scrubbing_secs = None;
                                    self.audio.seek(new_pos);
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

                    // Right: Volume lightsaber bar + Expand button
                    ui.allocate_ui_with_layout(
                        Vec2::new(right_w, 62.0),
                        Layout::right_to_left(Align::Center),
                        |ui| {
                            if current.is_some()
                                && widgets::icon_button(
                                    ui,
                                    Icon::Maximize,
                                    15.0,
                                    30.0,
                                    TEXT_MUTED,
                                    ACCENT_BLUE_LIGHT,
                                    "Ver en grande",
                                )
                                .clicked()
                            {
                                self.now_playing_open = true;
                            }

                            let (vchanged, new_vol, _, _) =
                                widgets::lightsaber_bar(ui, 88.0, self.volume, 1.0, true, 3.5);
                            if vchanged {
                                self.volume = new_vol;
                                self.muted = new_vol <= 0.001;
                                self.audio.set_volume(self.volume);
                            }

                            let vol_ic = if self.muted || self.volume <= 0.001 {
                                Icon::VolumeMute
                            } else {
                                Icon::Volume
                            };
                            if widgets::icon_button(
                                ui,
                                vol_ic,
                                16.0,
                                28.0,
                                TEXT_MUTED,
                                Color32::WHITE,
                                "Silenciar / Sonido",
                            )
                            .clicked()
                            {
                                self.toggle_mute();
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
            .frame(Frame::new().fill(BG_DEEP).inner_margin(Margin::same(26)))
            .show(ctx, |ui| {
                // Atmospheric ambient backdrop tinted by the album's seed color
                let full = ui.max_rect();
                let glow = theme::seed_color(&format!("{}-{}", track.artist, track.album));
                ui.painter().circle_filled(
                    pos2(full.left() + full.width() * 0.28, full.top() + full.height() * 0.36),
                    300.0,
                    Color32::from_rgba_unmultiplied(glow.r(), glow.g(), glow.b(), 36),
                );
                ui.painter().circle_filled(
                    pos2(full.right() - full.width() * 0.22, full.bottom() - full.height() * 0.25),
                    240.0,
                    Color32::from_rgba_unmultiplied(0, 255, 102, 12),
                );

                // Top Bar
                ui.horizontal(|ui| {
                    if widgets::pill_button(
                        ui,
                        Some(Icon::ChevronDown),
                        "Minimizar",
                        BG_CARD,
                        BG_HOVER,
                        TEXT_MAIN,
                        Some(BORDER_SUBTLE),
                        32.0,
                    )
                    .clicked()
                    {
                        self.now_playing_open = false;
                    }

                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if self.cached_ids.contains(&track.id) {
                            Frame::new()
                                .fill(Color32::from_rgba_unmultiplied(0, 255, 102, 22))
                                .stroke(Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(0, 255, 102, 85)))
                                .corner_radius(CornerRadius::same(14))
                                .inner_margin(Margin::symmetric(12, 5))
                                .show(ui, |ui| {
                                    ui.horizontal(|ui| {
                                        let (br, _) = ui.allocate_exact_size(Vec2::splat(12.0), Sense::hover());
                                        paint_icon(ui.painter(), br, Icon::Bolt, ACCENT_GREEN);
                                        ui.label(
                                            RichText::new("Reproduciendo desde caché local (0 KB)")
                                                .size(11.5)
                                                .strong()
                                                .color(ACCENT_GREEN),
                                        );
                                    });
                                });
                        }
                    });
                });

                ui.add_space(20.0);

                ui.columns(2, |cols| {
                    // Left Stage: Cover + Title + Controls
                    cols[0].vertical_centered(|ui| {
                        let cover_size = (ui.available_height() * 0.48).clamp(220.0, 320.0);
                        self.render_artwork(ui, &track, cover_size, 18);

                        ui.add_space(20.0);
                        ui.add(
                            Label::new(
                                RichText::new(&track.title)
                                    .size(22.0)
                                    .strong()
                                    .color(Color32::WHITE),
                            )
                            .truncate(),
                        );

                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            let artist_txt = if track.artist.is_empty() {
                                "Artista desconocido"
                            } else {
                                &track.artist
                            };
                            let approx_w = ((artist_txt.len() + track.album.len() + 4) as f32 * 7.2).min(ui.available_width());
                            ui.add_space(((ui.available_width() - approx_w) * 0.5).max(0.0));

                            let a_resp = ui
                                .add(
                                    Label::new(
                                        RichText::new(artist_txt)
                                            .size(14.0)
                                            .color(ACCENT_BLUE_LIGHT),
                                    )
                                    .sense(Sense::click()),
                                )
                                .on_hover_cursor(CursorIcon::PointingHand);
                            if a_resp.clicked() {
                                self.now_playing_open = false;
                                self.navigate(Route::ArtistDetail(artist_txt.to_string()));
                            }
                            if !track.album.is_empty() {
                                ui.label(RichText::new("·").color(TEXT_DIM));
                                let al_resp = ui
                                    .add(
                                        Label::new(
                                            RichText::new(&track.album)
                                                .size(14.0)
                                                .color(TEXT_MUTED),
                                        )
                                        .sense(Sense::click()),
                                    )
                                    .on_hover_cursor(CursorIcon::PointingHand);
                                if al_resp.clicked() {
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

                        ui.add_space(16.0);
                        let dur = snap.duration_secs.max(0.0);
                        let pos = self.scrubbing_secs.unwrap_or(snap.position_secs);
                        let bar_w = (ui.available_width() - 48.0).clamp(240.0, 440.0);

                        let (changed, new_pos, dragging, stopped) =
                            widgets::lightsaber_bar(ui, bar_w, pos, dur.max(1.0), dur > 0.0, 5.0);
                        if dragging {
                            self.scrubbing_secs = Some(new_pos);
                        }
                        if stopped || (changed && !dragging) {
                            self.scrubbing_secs = None;
                            self.audio.seek(new_pos);
                        }

                        ui.allocate_ui_with_layout(
                            vec2(bar_w, 16.0),
                            Layout::left_to_right(Align::Center),
                            |ui| {
                                ui.label(
                                    RichText::new(format_duration_secs(pos))
                                        .size(11.0)
                                        .monospace()
                                        .color(TEXT_MUTED),
                                );
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    ui.label(
                                        RichText::new(if dur > 0.0 {
                                            format_duration_secs(dur)
                                        } else {
                                            "--:--".to_string()
                                        })
                                        .size(11.0)
                                        .monospace()
                                        .color(TEXT_MUTED),
                                    );
                                });
                            },
                        );

                        ui.add_space(14.0);
                        ui.horizontal(|ui| {
                            ui.add_space(((ui.available_width() - 296.0) * 0.5).max(0.0));
                            let sh_col = if self.shuffle { ACCENT_GREEN } else { TEXT_MUTED };
                            if widgets::icon_button(ui, Icon::Shuffle, 18.0, 36.0, sh_col, Color32::WHITE, "Aleatorio").clicked() {
                                self.shuffle = !self.shuffle;
                            }
                            ui.add_space(10.0);
                            if widgets::icon_button(ui, Icon::SkipBack, 22.0, 38.0, TEXT_MAIN, Color32::WHITE, "Anterior").clicked() {
                                self.prev_track(ctx);
                            }
                            ui.add_space(12.0);
                            if widgets::play_circle_button(
                                ui,
                                56.0,
                                snap.is_playing,
                                is_loading,
                                ACCENT_BLUE,
                                Color32::WHITE,
                            )
                            .clicked()
                            {
                                self.audio.toggle_pause();
                            }
                            ui.add_space(12.0);
                            if widgets::icon_button(ui, Icon::SkipForward, 22.0, 38.0, TEXT_MAIN, Color32::WHITE, "Siguiente").clicked() {
                                self.next_track(ctx);
                            }
                            ui.add_space(10.0);
                            let (rep_ic, rep_col) = match self.repeat {
                                RepeatMode::Off => (Icon::Repeat, TEXT_MUTED),
                                RepeatMode::All => (Icon::Repeat, ACCENT_GREEN),
                                RepeatMode::One => (Icon::RepeatOne, ACCENT_GREEN),
                            };
                            if widgets::icon_button(ui, rep_ic, 18.0, 36.0, rep_col, Color32::WHITE, "Repetir").clicked() {
                                self.repeat = match self.repeat {
                                    RepeatMode::Off => RepeatMode::All,
                                    RepeatMode::All => RepeatMode::One,
                                    RepeatMode::One => RepeatMode::Off,
                                };
                            }
                            ui.add_space(6.0);
                            let heart_ic = if track.is_favorite { Icon::HeartFilled } else { Icon::Heart };
                            let heart_col = if track.is_favorite { ACCENT_GREEN } else { TEXT_MUTED };
                            if widgets::icon_button(ui, heart_ic, 19.0, 36.0, heart_col, ACCENT_GREEN, "Favorito").clicked() {
                                self.toggle_favorite(track.id.clone(), ctx);
                            }
                        });

                        ui.add_space(14.0);
                        ui.horizontal(|ui| {
                            ui.add_space(((ui.available_width() - 210.0) * 0.5).max(0.0));
                            let vol_ic = if self.muted || self.volume <= 0.001 {
                                Icon::VolumeMute
                            } else {
                                Icon::Volume
                            };
                            if widgets::icon_button(ui, vol_ic, 16.0, 28.0, TEXT_MUTED, Color32::WHITE, "Volumen").clicked() {
                                self.toggle_mute();
                            }
                            let (vc, nv, _, _) = widgets::lightsaber_bar(ui, 145.0, self.volume, 1.0, true, 4.0);
                            if vc {
                                self.volume = nv;
                                self.muted = nv <= 0.001;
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

                    // Right Stage: Glassmorphic Up Next Queue
                    Frame::new()
                        .fill(Color32::from_rgba_unmultiplied(13, 20, 38, 215))
                        .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
                        .corner_radius(CornerRadius::same(18))
                        .inner_margin(Margin::same(18))
                        .show(&mut cols[1], |ui| {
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
                                    .size(15.0)
                                    .strong()
                                    .color(Color32::WHITE),
                            );
                            ui.add_space(10.0);

                            ScrollArea::vertical().show(ui, |ui| {
                                if up_next.is_empty() {
                                    ui.add_space(32.0);
                                    ui.vertical_centered(|ui| {
                                        ui.label(
                                            RichText::new("No hay más canciones en cola")
                                                .size(13.0)
                                                .color(TEXT_MUTED),
                                        );
                                        ui.label(
                                            RichText::new("Minimiza para elegir otro álbum o playlist")
                                                .size(11.5)
                                                .color(TEXT_DIM),
                                        );
                                    });
                                } else {
                                    for (idx, t) in up_next {
                                        let row_id = ui.make_persistent_id(format!("q_{}_{}", t.id, idx));
                                        let hovered = ui.ctx().data(|d| d.get_temp::<bool>(row_id).unwrap_or(false));
                                        let fr = Frame::new()
                                            .fill(if hovered { BG_HOVER } else { Color32::TRANSPARENT })
                                            .corner_radius(CornerRadius::same(10))
                                            .inner_margin(Margin::symmetric(8, 6))
                                            .show(ui, |ui| {
                                                ui.set_width(ui.available_width());
                                                ui.horizontal(|ui| {
                                                    self.render_artwork(ui, &t, 36.0, 6);
                                                    ui.add_space(4.0);
                                                    ui.vertical(|ui| {
                                                        ui.set_max_width((ui.available_width() - 56.0).max(100.0));
                                                        ui.add(
                                                            Label::new(
                                                                RichText::new(&t.title)
                                                                    .size(12.5)
                                                                    .strong()
                                                                    .color(TEXT_MAIN),
                                                            )
                                                            .truncate(),
                                                        );
                                                        ui.add(
                                                            Label::new(
                                                                RichText::new(&t.artist)
                                                                    .size(11.0)
                                                                    .color(TEXT_MUTED),
                                                            )
                                                            .truncate(),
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
                                            .response;
                                        let click = ui
                                            .interact(fr.rect, row_id.with("c"), Sense::click())
                                            .on_hover_cursor(CursorIcon::PointingHand);
                                        let is_hovered = ui.rect_contains_pointer(fr.rect);
                                        ui.ctx().data_mut(|d| {
                                            d.insert_temp(row_id, is_hovered);
                                        });
                                        if click.clicked() {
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
            .frame(Frame::new().fill(BG_DEEP).inner_margin(Margin::symmetric(24, 18)))
            .show(ctx, |ui| {
                if let Some(toast) = self.toast.clone() {
                    let (bg, border, fg) = if toast.is_error {
                        (
                            Color32::from_rgba_unmultiplied(244, 63, 94, 24),
                            DANGER,
                            Color32::from_rgb(254, 205, 211),
                        )
                    } else if toast.is_success {
                        (
                            Color32::from_rgba_unmultiplied(0, 255, 102, 18),
                            ACCENT_GREEN,
                            Color32::from_rgb(209, 250, 229),
                        )
                    } else {
                        (
                            Color32::from_rgba_unmultiplied(0, 102, 255, 24),
                            ACCENT_BLUE,
                            ACCENT_BLUE_LIGHT,
                        )
                    };
                    Frame::new()
                        .fill(bg)
                        .stroke(Stroke::new(1.0_f32, border))
                        .corner_radius(CornerRadius::same(12))
                        .inner_margin(Margin::symmetric(14, 8))
                        .show(ui, |ui| {
                            ui.horizontal(|ui| {
                                ui.label(RichText::new(&toast.text).size(12.5).color(fg));
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    if widgets::icon_button(ui, Icon::Close, 12.0, 22.0, fg, Color32::WHITE, "").clicked() {
                                        self.toast = None;
                                    }
                                });
                            });
                        });
                    ui.add_space(12.0);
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
                        } => self.render_album_detail(
                            ui,
                            ctx,
                            &album,
                            artist.as_deref(),
                            from_artist,
                        ),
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
                    ui.add_space(24.0);
                });
            });
    }

    fn render_home_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(
                    RichText::new("BLACK MUSIC · MACOS NATIVO")
                        .size(10.5)
                        .strong()
                        .color(ACCENT_BLUE_BRIGHT),
                );
                ui.label(
                    RichText::new(format!("Hola, {}", self.logged_in_user))
                        .size(28.0)
                        .strong()
                        .color(Color32::WHITE),
                );
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !self.tracks.is_empty() {
                    if widgets::secondary_pill(ui, Some(Icon::Shuffle), "Aleatorio").clicked() {
                        self.play_list(self.tracks.clone(), 0, true, ctx);
                    }
                    if widgets::primary_pill(ui, Some(Icon::Play), "Reproducir todo").clicked() {
                        self.play_list(self.tracks.clone(), 0, false, ctx);
                    }
                }
            });
        });

        ui.add_space(18.0);

        let downloaded_count = self
            .tracks
            .iter()
            .filter(|t| self.cached_ids.contains(&t.id))
            .count();
        let fav_count = self.tracks.iter().filter(|t| t.is_favorite).count();

        // 5 Sleek Shortcut Tiles
        ui.columns(5, |cols| {
            let cards = [
                (Icon::User, "Artistas", self.stats.total_artists.to_string(), "Discografías", ACCENT_BLUE_BRIGHT, Route::LibraryArtists),
                (Icon::Disc, "Álbumes", self.stats.total_albums.to_string(), "Por nº de pista", ACCENT_BLUE_LIGHT, Route::LibraryAlbums),
                (Icon::Download, "Descargadas", downloaded_count.to_string(), "0 KB de tráfico", ACCENT_GREEN, Route::DownloadsTracks),
                (Icon::HeartFilled, "Favoritos", fav_count.to_string(), "Tus elegidas", ACCENT_GREEN, Route::Favorites),
                (Icon::Clock, "Recientes", self.history.len().to_string(), "Historial", ACCENT_BLUE_LIGHT, Route::Recent),
            ];
            for (i, (ic, title, value, sub, color, route)) in cards.into_iter().enumerate() {
                let cid = cols[i].make_persistent_id(format!("home_tile_{i}"));
                let hovered = cols[i].ctx().data(|d| d.get_temp::<bool>(cid).unwrap_or(false));
                let fr = Frame::new()
                    .fill(if hovered { BG_HOVER } else { BG_CARD })
                    .stroke(Stroke::new(
                        1.0_f32,
                        if hovered {
                            Color32::from_rgba_unmultiplied(color.r(), color.g(), color.b(), 110)
                        } else {
                            BORDER_SUBTLE
                        },
                    ))
                    .corner_radius(CornerRadius::same(16))
                    .inner_margin(Margin::same(14))
                    .show(&mut cols[i], |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            ui.label(RichText::new(title).size(12.0).color(TEXT_MUTED));
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                let (ir, _) = ui.allocate_exact_size(Vec2::splat(15.0), Sense::hover());
                                paint_icon(ui.painter(), ir, ic, color);
                            });
                        });
                        ui.add_space(6.0);
                        ui.label(RichText::new(value).size(24.0).strong().monospace().color(Color32::WHITE));
                        ui.label(RichText::new(sub).size(11.0).color(TEXT_DIM));
                    })
                    .response;
                let click = cols[i]
                    .interact(fr.rect, cid.with("c"), Sense::click())
                    .on_hover_cursor(CursorIcon::PointingHand);
                let is_hovered = cols[i].rect_contains_pointer(fr.rect);
                cols[i].ctx().data_mut(|d| {
                    d.insert_temp(cid, is_hovered);
                });
                if click.clicked() {
                    self.navigate(route);
                }
            }
        });

        ui.add_space(24.0);
        ui.label(
            RichText::new("Escuchado recientemente")
                .size(17.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(10.0);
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
                (None, "Todas", Route::LibraryAll, ACCENT_BLUE),
                (Some(Icon::User), "Por Artista", Route::LibraryArtists, ACCENT_BLUE),
                (Some(Icon::Disc), "Por Álbum", Route::LibraryAlbums, ACCENT_BLUE),
                (Some(Icon::Download), "Descargadas", Route::DownloadsTracks, ACCENT_GREEN),
            ];
            for (ic, label, target, accent) in tabs {
                let active = match (&target, &self.route) {
                    (Route::LibraryAll, Route::LibraryAll) => true,
                    (Route::LibraryArtists, Route::LibraryArtists | Route::ArtistDetail(_)) => true,
                    (Route::LibraryAlbums, Route::LibraryAlbums | Route::AlbumDetail { .. }) => true,
                    (Route::DownloadsTracks, Route::DownloadsTracks) => true,
                    _ => false,
                };
                let fill = if active { accent } else { BG_CARD };
                let hover = if active { accent } else { BG_HOVER };
                let fg = if active && accent == ACCENT_GREEN {
                    BG_DEEP
                } else if active {
                    Color32::WHITE
                } else {
                    TEXT_MUTED
                };
                let border = if active { None } else { Some(BORDER_SUBTLE) };
                if widgets::pill_button(ui, ic, label, fill, hover, fg, border, 30.0).clicked() {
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
                ui.label(RichText::new("Biblioteca").size(26.0).strong().color(Color32::WHITE));
                ui.label(
                    RichText::new(format!("{} canciones", list.len()))
                        .size(12.5)
                        .color(TEXT_MUTED),
                );
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !list.is_empty() {
                    if widgets::secondary_pill(ui, Some(Icon::Shuffle), "Aleatorio").clicked() {
                        self.play_list(list.clone(), 0, true, ctx);
                    }
                    if widgets::primary_pill(ui, Some(Icon::Play), "Reproducir").clicked() {
                        self.play_list(list.clone(), 0, false, ctx);
                    }
                }
            });
        });

        ui.add_space(12.0);
        self.render_library_tabs(ui);
        ui.add_space(14.0);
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
            .size(26.0)
            .strong()
            .color(Color32::WHITE),
        );
        ui.label(
            RichText::new(format!("{} artistas", groups.len()))
                .size(12.5)
                .color(TEXT_MUTED),
        );
        ui.add_space(12.0);
        if only_cached {
            self.render_downloads_tabs(ui);
        } else {
            self.render_library_tabs(ui);
        }
        ui.add_space(14.0);

        let cols_count = ((ui.available_width() / 192.0).floor() as usize).clamp(2, 6);
        let items: Vec<(String, Vec<Track>)> = groups.into_iter().collect();
        let accent = if only_cached { ACCENT_GREEN } else { ACCENT_BLUE };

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
                    let sub = format!("{} álbumes · {} pistas", album_count.len(), tracks.len());

                    let (clicked, play_clicked) = self.render_media_card(
                        &mut cols[i],
                        &cover,
                        artist,
                        &sub,
                        None,
                        true,
                        accent,
                    );
                    if play_clicked {
                        self.play_list(tracks.clone(), 0, false, ctx);
                    } else if clicked {
                        if only_cached {
                            self.navigate(Route::DownloadsArtistDetail(artist.clone()));
                        } else {
                            self.navigate(Route::ArtistDetail(artist.clone()));
                        }
                    }
                }
            });
            ui.add_space(12.0);
        }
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

        if widgets::secondary_pill(ui, Some(Icon::ChevronLeft), "Volver a Artistas").clicked() {
            self.navigate(Route::LibraryArtists);
            return;
        }
        ui.add_space(12.0);

        if let Some(cover) = tracks.first().cloned() {
            theme::hero_banner_frame().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    self.render_artwork(ui, &cover, 108.0, 54);
                    ui.add_space(16.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("ARTISTA")
                                .size(10.5)
                                .strong()
                                .color(ACCENT_BLUE_LIGHT),
                        );
                        ui.label(RichText::new(artist).size(26.0).strong().color(Color32::WHITE));
                        ui.label(
                            RichText::new(format!(
                                "{} álbumes · {} canciones",
                                album_groups.len(),
                                tracks.len()
                            ))
                            .size(12.5)
                            .color(TEXT_MUTED),
                        );
                        ui.add_space(10.0);
                        ui.horizontal(|ui| {
                            if widgets::primary_pill(ui, Some(Icon::Play), "Reproducir").clicked() {
                                self.play_list(tracks.clone(), 0, false, ctx);
                            }
                            if widgets::secondary_pill(ui, Some(Icon::Shuffle), "Aleatorio").clicked() {
                                self.play_list(tracks.clone(), 0, true, ctx);
                            }
                            if !self.offline_mode
                                && widgets::pill_button(
                                    ui,
                                    Some(Icon::Download),
                                    "Descargar todo",
                                    BG_CARD,
                                    BG_HOVER,
                                    ACCENT_GREEN,
                                    Some(Color32::from_rgba_unmultiplied(0, 255, 102, 70)),
                                    32.0,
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

        // Discografía
        ui.add_space(20.0);
        ui.label(
            RichText::new(format!("Discografía ({})", album_groups.len()))
                .size(17.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(10.0);

        let cols_count = ((ui.available_width() / 192.0).floor() as usize).clamp(2, 6);
        let albums_vec: Vec<(String, Vec<Track>)> = album_groups.into_iter().collect();
        for chunk in albums_vec.chunks(cols_count) {
            ui.columns(cols_count, |cols| {
                for (i, (alb_name, alb_tracks)) in chunk.iter().enumerate() {
                    let cover = alb_tracks
                        .iter()
                        .find(|t| t.artwork_url.is_some())
                        .unwrap_or(&alb_tracks[0])
                        .clone();
                    let sub = format!("{} canciones", alb_tracks.len());
                    let (clicked, play_clicked) = self.render_media_card(
                        &mut cols[i],
                        &cover,
                        alb_name,
                        &sub,
                        None,
                        false,
                        ACCENT_BLUE,
                    );
                    if play_clicked {
                        self.play_list(alb_tracks.clone(), 0, false, ctx);
                    } else if clicked {
                        self.navigate(Route::AlbumDetail {
                            album: alb_name.clone(),
                            artist: Some(artist.to_string()),
                            from_artist: true,
                        });
                    }
                }
            });
            ui.add_space(12.0);
        }

        ui.add_space(14.0);
        ui.label(
            RichText::new("Todas las canciones")
                .size(17.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(10.0);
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
            .size(26.0)
            .strong()
            .color(Color32::WHITE),
        );
        ui.label(
            RichText::new(format!("{} álbumes", groups.len()))
                .size(12.5)
                .color(TEXT_MUTED),
        );
        ui.add_space(12.0);
        if only_cached {
            self.render_downloads_tabs(ui);
        } else {
            self.render_library_tabs(ui);
        }
        ui.add_space(14.0);

        let cols_count = ((ui.available_width() / 192.0).floor() as usize).clamp(2, 6);
        let items: Vec<(String, Vec<Track>)> = groups.into_iter().collect();
        let accent = if only_cached { ACCENT_GREEN } else { ACCENT_BLUE };

        for chunk in items.chunks(cols_count) {
            ui.columns(cols_count, |cols| {
                for (i, (alb_name, tracks)) in chunk.iter().enumerate() {
                    let cover = tracks
                        .iter()
                        .find(|t| t.artwork_url.is_some())
                        .unwrap_or(&tracks[0])
                        .clone();
                    let meta = format!("{} canciones", tracks.len());
                    let (clicked, play_clicked) = self.render_media_card(
                        &mut cols[i],
                        &cover,
                        alb_name,
                        &cover.artist,
                        Some(&meta),
                        false,
                        accent,
                    );
                    if play_clicked {
                        self.play_list(tracks.clone(), 0, false, ctx);
                    } else if clicked {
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
            ui.add_space(12.0);
        }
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
        tracks.sort_by(compare_album_tracks);

        if from_artist {
            if let Some(art) = artist_filter {
                if widgets::secondary_pill(
                    ui,
                    Some(Icon::ChevronLeft),
                    &format!("Volver a {art}"),
                )
                .clicked()
                {
                    self.navigate(Route::ArtistDetail(art.to_string()));
                    return;
                }
            }
        } else if widgets::secondary_pill(ui, Some(Icon::ChevronLeft), "Volver a Álbumes").clicked()
        {
            self.navigate(Route::LibraryAlbums);
            return;
        }
        ui.add_space(12.0);

        if let Some(cover) = tracks.first().cloned() {
            let main_artist = artist_filter
                .map(|s| s.to_string())
                .unwrap_or_else(|| cover.artist.clone());
            theme::hero_banner_frame().show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    self.render_artwork(ui, &cover, 120.0, 14);
                    ui.add_space(16.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("ÁLBUM · ORDENADO POR Nº DE PISTA")
                                .size(10.5)
                                .strong()
                                .color(ACCENT_BLUE_LIGHT),
                        );
                        ui.label(RichText::new(album).size(26.0).strong().color(Color32::WHITE));
                        ui.horizontal(|ui| {
                            let a_resp = ui
                                .add(
                                    Label::new(
                                        RichText::new(&main_artist)
                                            .size(13.5)
                                            .strong()
                                            .color(ACCENT_BLUE_LIGHT),
                                    )
                                    .sense(Sense::click()),
                                )
                                .on_hover_cursor(CursorIcon::PointingHand);
                            if a_resp.clicked() {
                                self.navigate(Route::ArtistDetail(main_artist.clone()));
                            }
                            ui.label(
                                RichText::new(format!("· {} canciones", tracks.len()))
                                    .size(12.5)
                                    .color(TEXT_MUTED),
                            );
                        });
                        ui.add_space(10.0);
                        ui.horizontal(|ui| {
                            if widgets::primary_pill(ui, Some(Icon::Play), "Reproducir").clicked() {
                                self.play_list(tracks.clone(), 0, false, ctx);
                            }
                            if widgets::secondary_pill(ui, Some(Icon::Shuffle), "Aleatorio").clicked() {
                                self.play_list(tracks.clone(), 0, true, ctx);
                            }
                            if !self.offline_mode
                                && widgets::pill_button(
                                    ui,
                                    Some(Icon::Download),
                                    "Descargar álbum",
                                    BG_CARD,
                                    BG_HOVER,
                                    ACCENT_GREEN,
                                    Some(Color32::from_rgba_unmultiplied(0, 255, 102, 70)),
                                    32.0,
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

        ui.add_space(14.0);
        self.render_track_table(ui, ctx, &tracks, true, false, None);
    }

    fn render_downloads_tabs(&mut self, ui: &mut egui::Ui) {
        ui.horizontal(|ui| {
            let tabs = [
                (None, "Canciones", Route::DownloadsTracks),
                (Some(Icon::User), "Por Artista", Route::DownloadsArtists),
                (Some(Icon::Disc), "Por Álbum", Route::DownloadsAlbums),
            ];
            for (ic, label, target) in tabs {
                let active = self.route == target;
                let fill = if active { ACCENT_GREEN } else { BG_CARD };
                let hover = if active { ACCENT_GREEN } else { BG_HOVER };
                let fg = if active { BG_DEEP } else { TEXT_MUTED };
                let border = if active { None } else { Some(BORDER_SUBTLE) };
                if widgets::pill_button(ui, ic, label, fill, hover, fg, border, 30.0).clicked() {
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

        Frame::new()
            .fill(Color32::from_rgb(9, 26, 28))
            .stroke(Stroke::new(1.0_f32, Color32::from_rgba_unmultiplied(0, 255, 102, 70)))
            .corner_radius(CornerRadius::same(18))
            .inner_margin(Margin::same(20))
            .show(ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    let (badge_r, _) = ui.allocate_exact_size(Vec2::splat(56.0), Sense::hover());
                    ui.painter().rect_filled(
                        badge_r,
                        CornerRadius::same(14),
                        Color32::from_rgba_unmultiplied(0, 255, 102, 28),
                    );
                    paint_icon(
                        ui.painter(),
                        egui::Rect::from_center_size(badge_r.center(), Vec2::splat(26.0)),
                        Icon::Download,
                        ACCENT_GREEN,
                    );
                    ui.add_space(10.0);
                    ui.vertical(|ui| {
                        ui.label(
                            RichText::new("CACHÉ NATIVO EN DISCO · 0 KB DE TRÁFICO")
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
                        ui.label(RichText::new(heading).size(25.0).strong().color(Color32::WHITE));
                        ui.label(
                            RichText::new(format!(
                                "{} canciones guardadas · {}",
                                list.len(),
                                format_bytes(self.cache_bytes)
                            ))
                            .size(12.5)
                            .color(TEXT_MUTED),
                        );
                    });
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if !list.is_empty() {
                            if widgets::secondary_pill(ui, Some(Icon::Shuffle), "Aleatorio").clicked() {
                                self.play_list(list.clone(), 0, true, ctx);
                            }
                            if widgets::pill_button(
                                ui,
                                Some(Icon::Play),
                                "Reproducir",
                                ACCENT_GREEN,
                                Color32::from_rgb(56, 255, 134),
                                BG_DEEP,
                                None,
                                32.0,
                            )
                            .clicked()
                            {
                                self.play_list(list.clone(), 0, false, ctx);
                            }
                        }
                    });
                });
            });

        ui.add_space(12.0);
        self.render_downloads_tabs(ui);
        ui.add_space(14.0);

        if list.is_empty() {
            theme::card_frame().show(ui, |ui| {
                ui.vertical_centered(|ui| {
                    ui.add_space(18.0);
                    let (ir, _) = ui.allocate_exact_size(Vec2::splat(36.0), Sense::hover());
                    paint_icon(ui.painter(), ir, Icon::Download, ACCENT_GREEN);
                    ui.add_space(8.0);
                    ui.label(
                        RichText::new("Aún no tienes canciones en caché local")
                            .size(15.0)
                            .strong()
                            .color(Color32::WHITE),
                    );
                    ui.label(
                        RichText::new("Reproduce cualquier canción o descarga un álbum completo para tenerlo aquí al instante.")
                            .size(12.5)
                            .color(TEXT_MUTED),
                    );
                    ui.add_space(12.0);
                    if widgets::primary_pill(ui, Some(Icon::Library), "Explorar Biblioteca").clicked() {
                        self.navigate(Route::LibraryAll);
                    }
                    ui.add_space(14.0);
                });
            });
        } else {
            self.render_track_table(ui, ctx, &list, album_filter.is_some(), true, None);
        }
    }

    fn render_favorites_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        let mut favs: Vec<Track> = self.tracks.iter().filter(|t| t.is_favorite).cloned().collect();
        favs.sort_by(|a, b| normalize_search(&a.title).cmp(&normalize_search(&b.title)));

        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(RichText::new("Favoritos").size(26.0).strong().color(Color32::WHITE));
                ui.label(
                    RichText::new(format!("{} canciones favoritas", favs.len()))
                        .size(12.5)
                        .color(TEXT_MUTED),
                );
            });
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if !favs.is_empty() {
                    if widgets::secondary_pill(ui, Some(Icon::Shuffle), "Aleatorio").clicked() {
                        self.play_list(favs.clone(), 0, true, ctx);
                    }
                    if widgets::primary_pill(ui, Some(Icon::Play), "Reproducir").clicked() {
                        self.play_list(favs.clone(), 0, false, ctx);
                    }
                }
            });
        });
        ui.add_space(14.0);
        self.render_track_table(ui, ctx, &favs, false, false, None);
    }

    fn render_recent_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        let list: Vec<Track> = self.history.iter().map(|h| h.track.clone()).collect();
        ui.label(
            RichText::new("Escuchado recientemente")
                .size(26.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(14.0);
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
        theme::hero_banner_frame().show(ui, |ui| {
            ui.set_width(ui.available_width());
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
                            .size(26.0)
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
                            && widgets::pill_button(
                                ui,
                                Some(Icon::Download),
                                "Descargar playlist",
                                BG_CARD,
                                BG_HOVER,
                                ACCENT_GREEN,
                                Some(Color32::from_rgba_unmultiplied(0, 255, 102, 70)),
                                32.0,
                            )
                            .clicked()
                        {
                            self.download_tracks_to_cache(tracks.clone(), ctx);
                        }
                        if widgets::primary_pill(ui, Some(Icon::Play), "Reproducir").clicked() {
                            self.play_list(tracks.clone(), 0, false, ctx);
                        }
                    }
                });
            });
        });

        ui.add_space(14.0);
        self.render_track_table(ui, ctx, &tracks, false, false, None);
    }

    fn render_settings_view(&mut self, ui: &mut egui::Ui, ctx: &Context) {
        ui.label(
            RichText::new("Ajustes y Caché Local")
                .size(26.0)
                .strong()
                .color(Color32::WHITE),
        );
        ui.add_space(14.0);

        theme::card_frame().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(
                RichText::new("Servidor conectado")
                    .size(15.0)
                    .strong()
                    .color(Color32::WHITE),
            );
            ui.add_space(8.0);
            let server = self
                .api
                .as_ref()
                .map(|a| a.base_url().to_string())
                .unwrap_or_else(|| self.server_url_input.clone());
            ui.label(RichText::new(format!("URL: {server}")).size(13.0).color(TEXT_MUTED));
            ui.label(
                RichText::new(format!("Usuario: {}", self.logged_in_user))
                    .size(13.0)
                    .color(TEXT_MUTED),
            );
            ui.label(
                RichText::new("Motor: 100% Rust nativo · SF Pro · CoreAudio + Symphonia (Cero Chrome)")
                    .size(12.0)
                    .color(ACCENT_GREEN),
            );
        });

        ui.add_space(14.0);

        theme::card_frame().show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(
                RichText::new("Caché local en disco")
                    .size(15.0)
                    .strong()
                    .color(Color32::WHITE),
            );
            ui.add_space(8.0);
            ui.label(
                RichText::new(format!(
                    "{} canciones en disco · {}",
                    self.cached_ids.len(),
                    format_bytes(self.cache_bytes)
                ))
                .size(13.5)
                .color(TEXT_MAIN),
            );
            ui.label(
                RichText::new(self.cache.audio_dir.display().to_string())
                    .size(11.5)
                    .monospace()
                    .color(TEXT_DIM),
            );
            ui.add_space(12.0);
            ui.horizontal(|ui| {
                if widgets::pill_button(
                    ui,
                    Some(Icon::Download),
                    "Ver descargadas",
                    BG_HOVER,
                    Color32::from_rgb(24, 38, 72),
                    ACCENT_GREEN,
                    Some(Color32::from_rgba_unmultiplied(0, 255, 102, 70)),
                    32.0,
                )
                .clicked()
                {
                    self.navigate(Route::DownloadsTracks);
                }
                if widgets::pill_button(
                    ui,
                    Some(Icon::Trash),
                    "Vaciar caché",
                    Color32::from_rgba_unmultiplied(244, 63, 94, 24),
                    Color32::from_rgba_unmultiplied(244, 63, 94, 48),
                    DANGER,
                    Some(Color32::from_rgba_unmultiplied(244, 63, 94, 90)),
                    32.0,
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

    /// Clean Spotify / Apple Music style track table with animated equalizer & hover play.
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
        let time = ui.input(|i| i.time);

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

        // Subtle table container
        Frame::new()
            .fill(Color32::from_rgba_unmultiplied(11, 17, 34, 180))
            .stroke(Stroke::new(1.0_f32, BORDER_SUBTLE))
            .corner_radius(CornerRadius::same(16))
            .inner_margin(Margin::symmetric(10, 8))
            .show(ui, |ui| {
                let table_w = ui.available_width();
                let title_col_w = (table_w * 0.44).max(200.0);
                let album_col_w = (table_w * 0.28).max(120.0);

                // Table column header
                ui.horizontal(|ui| {
                    ui.add_space(10.0);
                    ui.allocate_ui(vec2(28.0, 18.0), |ui| {
                        ui.centered_and_justified(|ui| {
                            ui.label(RichText::new("#").size(10.5).strong().color(TEXT_DIM));
                        });
                    });
                    ui.add_space(46.0);
                    ui.allocate_ui(vec2(title_col_w - 46.0, 18.0), |ui| {
                        ui.label(RichText::new("TÍTULO").size(10.5).strong().color(TEXT_DIM));
                    });
                    ui.allocate_ui(vec2(album_col_w, 18.0), |ui| {
                        ui.label(RichText::new("ÁLBUM").size(10.5).strong().color(TEXT_DIM));
                    });
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.add_space(8.0);
                        let (cr, _) = ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                        paint_icon(ui.painter(), cr, Icon::Clock, TEXT_DIM);
                    });
                });

                ui.add_space(4.0);
                let sep = ui.allocate_space(vec2(ui.available_width(), 1.0)).1;
                ui.painter().line_segment(
                    [sep.left_center(), sep.right_center()],
                    Stroke::new(1.0_f32, BORDER_SUBTLE),
                );
                ui.add_space(4.0);

                for (idx, track) in tracks.iter().enumerate() {
                    let pos = get_track_position(track);
                    if multi_disc {
                        let d = pos.disc_number.unwrap_or(1);
                        if last_disc != Some(d) {
                            last_disc = Some(d);
                            ui.add_space(6.0);
                            ui.horizontal(|ui| {
                                ui.add_space(10.0);
                                let (dr, _) = ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                                paint_icon(ui.painter(), dr, Icon::Disc, ACCENT_BLUE_BRIGHT);
                                ui.label(
                                    RichText::new(format!("DISCO {d}"))
                                        .size(11.0)
                                        .strong()
                                        .color(ACCENT_BLUE_LIGHT),
                                );
                            });
                            ui.add_space(4.0);
                        }
                    }

                    let is_active = current_id.as_deref() == Some(track.id.as_str());
                    let is_cached = self.cached_ids.contains(&track.id);
                    let dl_progress = self.downloading_progress.get(&track.id).copied();

                    let row_id = ui.make_persistent_id(format!("row_{}_{}", track.id, idx));
                    let hovered = ui.ctx().data(|d| d.get_temp::<bool>(row_id).unwrap_or(false));

                    let bg = if is_active {
                        Color32::from_rgba_unmultiplied(0, 102, 255, 32)
                    } else if hovered {
                        BG_HOVER
                    } else {
                        Color32::TRANSPARENT
                    };

                    let mut play_trigger = false;
                    let fr = Frame::new()
                        .fill(bg)
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(Margin::symmetric(8, 6))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                // Col 1: # / Equalizer / Hover Play
                                let (num_rect, num_resp) =
                                    ui.allocate_exact_size(Vec2::splat(28.0), Sense::click());
                                let num_resp = num_resp.on_hover_cursor(CursorIcon::PointingHand);
                                if is_active && is_playing && !hovered {
                                    let eq_r = egui::Rect::from_center_size(
                                        num_rect.center(),
                                        vec2(13.0, 13.0),
                                    );
                                    paint_equalizer(ui.painter(), eq_r, time);
                                } else if hovered {
                                    let ic = if is_active && is_playing {
                                        Icon::Pause
                                    } else {
                                        Icon::Play
                                    };
                                    paint_icon(
                                        ui.painter(),
                                        egui::Rect::from_center_size(num_rect.center(), Vec2::splat(13.0)),
                                        ic,
                                        if is_active { ACCENT_BLUE_BRIGHT } else { Color32::WHITE },
                                    );
                                } else {
                                    let num_str = if show_track_number {
                                        pos.track_number
                                            .map(|n| n.to_string())
                                            .unwrap_or_else(|| (idx + 1).to_string())
                                    } else {
                                        (idx + 1).to_string()
                                    };
                                    ui.painter().text(
                                        num_rect.center(),
                                        egui::Align2::CENTER_CENTER,
                                        num_str,
                                        FontId::monospace(11.5),
                                        if is_active { ACCENT_BLUE_BRIGHT } else { TEXT_DIM },
                                    );
                                }
                                if num_resp.clicked() {
                                    play_trigger = true;
                                }

                                // Col 2: Artwork + Title + Artist
                                self.render_artwork(ui, track, 38.0, 7);
                                ui.add_space(4.0);

                                ui.allocate_ui_with_layout(
                                    vec2((title_col_w - 50.0).max(140.0), 38.0),
                                    Layout::top_down(Align::LEFT),
                                    |ui| {
                                        let t_resp = ui
                                            .add(
                                                Label::new(
                                                    RichText::new(&track.title)
                                                        .size(13.0)
                                                        .strong()
                                                        .color(if is_active {
                                                            ACCENT_BLUE_LIGHT
                                                        } else {
                                                            TEXT_MAIN
                                                        }),
                                                )
                                                .truncate()
                                                .sense(Sense::click()),
                                            )
                                            .on_hover_cursor(CursorIcon::PointingHand);
                                        if t_resp.clicked() {
                                            play_trigger = true;
                                        }

                                        let artist_str = if track.artist.is_empty() {
                                            "Artista desconocido"
                                        } else {
                                            &track.artist
                                        };
                                        let a_resp = ui
                                            .add(
                                                Label::new(
                                                    RichText::new(artist_str)
                                                        .size(11.5)
                                                        .color(TEXT_MUTED),
                                                )
                                                .truncate()
                                                .sense(Sense::click()),
                                            )
                                            .on_hover_cursor(CursorIcon::PointingHand);
                                        if a_resp.clicked() {
                                            self.navigate(Route::ArtistDetail(artist_str.to_string()));
                                        }
                                    },
                                );

                                // Col 3: Clickable Album
                                ui.allocate_ui_with_layout(
                                    vec2(album_col_w, 38.0),
                                    Layout::left_to_right(Align::Center),
                                    |ui| {
                                        let alb_label = if track.album.is_empty() {
                                            "Sin álbum"
                                        } else {
                                            track.album.as_str()
                                        };
                                        let al_resp = ui
                                            .add(
                                                Label::new(
                                                    RichText::new(alb_label)
                                                        .size(12.0)
                                                        .color(TEXT_MUTED),
                                                )
                                                .truncate()
                                                .sense(Sense::click()),
                                            )
                                            .on_hover_cursor(CursorIcon::PointingHand);
                                        if al_resp.clicked() {
                                            self.navigate(Route::AlbumDetail {
                                                album: alb_label.to_string(),
                                                artist: artist_context.map(|s| s.to_string()),
                                                from_artist: artist_context.is_some(),
                                            });
                                        }
                                    },
                                );

                                // Col 4: Duration + Favorite + Cache/Download
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    ui.add_space(4.0);
                                    ui.label(
                                        RichText::new(format_duration_ms(track.duration_ms))
                                            .size(11.5)
                                            .monospace()
                                            .color(TEXT_DIM),
                                    );
                                    ui.add_space(6.0);

                                    let heart_ic = if track.is_favorite {
                                        Icon::HeartFilled
                                    } else {
                                        Icon::Heart
                                    };
                                    let heart_col = if track.is_favorite {
                                        ACCENT_GREEN
                                    } else if hovered {
                                        TEXT_MUTED
                                    } else {
                                        Color32::TRANSPARENT
                                    };
                                    if widgets::icon_button(
                                        ui,
                                        heart_ic,
                                        14.0,
                                        26.0,
                                        heart_col,
                                        if track.is_favorite { ACCENT_GREEN } else { Color32::WHITE },
                                        "Favorito",
                                    )
                                    .clicked()
                                    {
                                        self.toggle_favorite(track.id.clone(), ctx);
                                    }

                                    if let Some(pct) = dl_progress {
                                        ui.label(
                                            RichText::new(format!("{}%", (pct * 100.0).round() as u32))
                                                .size(10.5)
                                                .monospace()
                                                .color(ACCENT_BLUE_BRIGHT),
                                        );
                                    } else if is_cached {
                                        if allow_remove_cache
                                            && widgets::icon_button(
                                                ui,
                                                Icon::Trash,
                                                13.5,
                                                24.0,
                                                TEXT_DIM,
                                                DANGER,
                                                "Quitar del caché local",
                                            )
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
                                        let (br, _) = ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                                        paint_icon(ui.painter(), br, Icon::Bolt, ACCENT_GREEN);
                                    } else if !self.offline_mode && hovered {
                                        if widgets::icon_button(
                                            ui,
                                            Icon::Download,
                                            13.5,
                                            24.0,
                                            TEXT_MUTED,
                                            ACCENT_GREEN,
                                            "Descargar al caché local",
                                        )
                                        .clicked()
                                        {
                                            self.download_tracks_to_cache(vec![track.clone()], ctx);
                                        }
                                    }
                                });
                            });
                        })
                        .response;

                    let is_hovered = ui.rect_contains_pointer(fr.rect);
                    ui.ctx().data_mut(|d| {
                        d.insert_temp(row_id, is_hovered);
                    });

                    if play_trigger {
                        if is_active {
                            self.audio.toggle_pause();
                        } else {
                            self.play_track_in_list(track, tracks, ctx);
                        }
                    }
                }
            });
    }
}

impl eframe::App for BlackMusicApp {
    fn update(&mut self, ctx: &Context, _frame: &mut eframe::Frame) {
        self.poll_background_events(ctx);
        self.handle_track_finished(ctx);
        self.handle_keyboard(ctx);

        let snap = self.audio.snapshot();
        if snap.is_playing || !self.downloading_progress.is_empty() || self.booting {
            ctx.request_repaint_after(std::time::Duration::from_millis(60));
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
