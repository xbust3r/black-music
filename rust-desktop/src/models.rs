use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnerStatus {
    #[serde(default)]
    pub setup_required: bool,
    #[serde(default)]
    pub authenticated: bool,
    pub username: Option<String>,
    pub csrf_token: Option<String>,
    #[serde(default)]
    pub remember_me: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    #[serde(default)]
    pub mime_type: String,
    #[serde(default)]
    pub size_bytes: u64,
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub folder_id: String,
    #[serde(default)]
    pub folder_path: String,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default)]
    pub play_count: u64,
    pub last_played_at: Option<String>,
    pub drive_modified_time: Option<String>,
    #[serde(default)]
    pub stream_url: String,
    pub artwork_url: Option<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TracksResponse {
    pub tracks: Vec<Track>,
    #[serde(default)]
    pub total: usize,
    #[serde(default)]
    pub limit: usize,
    #[serde(default)]
    pub offset: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Playlist {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_cover_color")]
    pub cover_color: String,
    #[serde(default)]
    pub track_count: usize,
    #[serde(default)]
    pub total_duration_ms: u64,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

fn default_cover_color() -> String {
    "#0066FF".to_string()
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistsResponse {
    pub playlists: Vec<Playlist>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistTrackItem {
    pub position: usize,
    #[serde(default)]
    pub added_at: String,
    pub track: Track,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistDetail {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_cover_color")]
    pub cover_color: String,
    #[serde(default)]
    pub track_count: usize,
    #[serde(default)]
    pub total_duration_ms: u64,
    #[serde(default)]
    pub tracks: Vec<PlaylistTrackItem>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    #[serde(default)]
    pub history_id: u64,
    #[serde(default)]
    pub played_at: String,
    pub track: Track,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryResponse {
    pub history: Vec<HistoryItem>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryStats {
    #[serde(default)]
    pub total_tracks: usize,
    #[serde(default)]
    pub total_favorites: usize,
    #[serde(default)]
    pub total_playlists: usize,
    #[serde(default)]
    pub total_artists: usize,
    #[serde(default)]
    pub total_albums: usize,
    #[serde(default)]
    pub total_size_bytes: u64,
    #[serde(default)]
    pub total_duration_ms: u64,
    pub last_sync_at: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    #[serde(default)]
    pub status: String,
    pub folder_name: Option<String>,
    #[serde(default)]
    pub folders_scanned: usize,
    #[serde(default)]
    pub files_found: usize,
    #[serde(default)]
    pub tracks_added: usize,
    #[serde(default)]
    pub tracks_updated: usize,
    #[serde(default)]
    pub tracks_removed: usize,
    pub last_sync_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiErrorEnvelope {
    pub error: ApiErrorBody,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct PersistedSession {
    pub server_url: String,
    pub username: String,
    pub remember_cookie_name: Option<String>,
    pub remember_cookie_value: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct OfflineSnapshot {
    pub saved_at_unix: u64,
    pub username: String,
    pub tracks: Vec<Track>,
    pub playlists: Vec<Playlist>,
    pub history: Vec<HistoryItem>,
    pub stats: LibraryStats,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RepeatMode {
    Off,
    All,
    One,
}
