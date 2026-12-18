//! Song requests made in the web app, and the Studio nodes that fulfil them.
//!
//! A request carries what the catalogue knows about a song and, optionally, a
//! link to it as a reference. It never carries audio: a Studio node picks the
//! audio, processes the song and sends the finished `.nge` back.

use std::{
    collections::HashMap,
    fs,
    path::{Path as FsPath, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Body,
    extract::{Path, Query, Request, State},
    http::{header, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Extension, Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use futures_util::StreamExt;
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

use crate::{auth::SessionUser, state::AppState};

pub(crate) mod wishes;

const MAX_REQUESTS: usize = 1000;
const LISTED_REQUESTS: usize = 200;
const MAX_TEXT: usize = 200;
const MAX_URL: usize = 500;
const MAX_UPLOAD: u64 = 512 * 1024 * 1024;
/// A node that has not been heard from for this long counts as closed.
const ONLINE_FOR: Duration = Duration::from_secs(45);
/// A request held by a node that stayed quiet this long goes back to the queue.
const CLAIM_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const REFERENCE_HOSTS: [&str; 5] = [
    "music.youtube.com",
    "www.youtube.com",
    "youtube.com",
    "youtu.be",
    "open.spotify.com",
];
const COVER_HOST_SUFFIX: &str = ".mzstatic.com";

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

type Fail = (StatusCode, &'static str);

fn refuse(status: StatusCode, message: &str) -> Response {
    (status, message.to_string()).into_response()
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Status {
    Pending,
    Approved,
    Claimed,
    Processing,
    Done,
    Failed,
    Rejected,
}

impl Status {
    fn finished(self) -> bool {
        matches!(self, Self::Done | Self::Failed | Self::Rejected)
    }

    fn held(self) -> bool {
        matches!(self, Self::Claimed | Self::Processing)
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SongRequest {
    id: Uuid,
    created: u64,
    requested_by: String,
    title: String,
    artist: String,
    album: String,
    genre: Option<String>,
    year: Option<u16>,
    cover_url: Option<String>,
    reference_url: Option<String>,
    status: Status,
    node: Option<Uuid>,
    node_name: Option<String>,
    message: Option<String>,
    file: Option<String>,
    /// The invite list this was asked from, if it came from one.
    #[serde(default)]
    list: Option<Uuid>,
}

#[derive(Clone, Serialize, Deserialize)]
struct NodeRecord {
    id: Uuid,
    name: String,
    token_hash: String,
    created: u64,
}

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    requests: Vec<SongRequest>,
    nodes: Vec<NodeRecord>,
}

#[derive(Clone, Default)]
struct Presence {
    seen: Option<Instant>,
    version: String,
    ai_ready: bool,
    busy: Option<Uuid>,
}

/// Requests and node tokens, kept in `requests.json` in the data folder.
pub(crate) struct RequestHub {
    path: PathBuf,
    saved: Mutex<Saved>,
    presence: Mutex<HashMap<Uuid, Presence>>,
}

impl RequestHub {
    pub(crate) fn load(path: PathBuf) -> Self {
        let saved = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                tracing::error!("requests.json is corrupt; it was set aside and a new one started");
                let _ = fs::rename(&path, path.with_extension("json.corrupt"));
                Saved::default()
            }),
            Err(_) => Saved::default(),
        };
        Self {
            path,
            saved: Mutex::new(saved),
            presence: Mutex::new(HashMap::new()),
        }
    }

    /// Runs `change` on the saved data and writes it back.
    fn update<R>(&self, change: impl FnOnce(&mut Saved) -> R) -> R {
        let mut saved = lock(&self.saved);
        let out = change(&mut saved);
        let tmp = self.path.with_extension("json.tmp");
        let written = serde_json::to_vec_pretty(&*saved)
            .map_err(std::io::Error::other)
            .and_then(|bytes| fs::write(&tmp, bytes))
            .and_then(|()| fs::rename(&tmp, &self.path));
        if let Err(error) = written {
            tracing::warn!("could not save requests: {error}");
        }
        out
    }

    fn online(&self, node: Uuid) -> bool {
        lock(&self.presence)
            .get(&node)
            .and_then(|presence| presence.seen)
            .is_some_and(|seen| seen.elapsed() < ONLINE_FOR)
    }

    /// Puts requests held by a node that has gone quiet back in the queue.
    fn release_stale(&self) {
        let quiet = |node: Option<Uuid>, presence: &HashMap<Uuid, Presence>| {
            node.is_some_and(|node| {
                presence
                    .get(&node)
                    .and_then(|presence| presence.seen)
                    .is_none_or(|seen| seen.elapsed() > CLAIM_TIMEOUT)
            })
        };
        let presence = lock(&self.presence).clone();
        let any = lock(&self.saved)
            .requests
            .iter()
            .any(|request| request.status.held() && quiet(request.node, &presence));
        if !any {
            return;
        }
        self.update(|saved| {
            for request in &mut saved.requests {
                if request.status.held() && quiet(request.node, &presence) {
                    request.status = Status::Approved;
                    request.node = None;
                    request.node_name = None;
                    request.message =
                        Some("O Studio parou de responder; o pedido voltou para a fila.".into());
                }
            }
        });
    }

    fn node_for_token(&self, token: &str) -> Option<Uuid> {
        let hash = blake3::hash(token.as_bytes()).to_hex().to_string();
        lock(&self.saved)
            .nodes
            .iter()
            .find(|node| node.token_hash == hash)
            .map(|node| node.id)
    }
}

pub(crate) fn is_admin(state: &AppState, session: Option<&SessionUser>) -> bool {
    match (state.auth(), session) {
        (None, _) => true,
        (Some(auth), Some(session)) => session.phone.is_none() && auth.is_admin(session.user),
        (Some(_), None) => false,
    }
}

pub(crate) fn requester(state: &AppState, session: Option<&SessionUser>) -> String {
    state
        .auth()
        .zip(session)
        .and_then(|(auth, session)| auth.username_of(session.user))
        .unwrap_or_else(|| "convidado".to_string())
}

fn clean(text: &str, max: usize) -> Option<String> {
    let text = text.trim();
    (!text.is_empty() && text.chars().count() <= max).then(|| text.to_string())
}

/// The host of an `https://` address with no credentials or port in front of it.
fn https_host(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("https://")?;
    let host = rest.split(['/', '?', '#']).next()?;
    (!host.contains(['@', ':'])).then_some(host)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NewRequest {
    title: String,
    artist: String,
    #[serde(default)]
    album: String,
    genre: Option<String>,
    year: Option<u16>,
    cover_url: Option<String>,
    reference_url: Option<String>,
}

/// Adds a request, making room by dropping the oldest finished one when the list is full.
fn store_request(state: &AppState, request: &SongRequest) -> bool {
    state.requests.update(|saved| {
        if saved.requests.len() >= MAX_REQUESTS {
            let Some(oldest) = saved
                .requests
                .iter()
                .position(|request| request.status.finished())
            else {
                return false;
            };
            saved.requests.remove(oldest);
        }
        saved.requests.push(request.clone());
        true
    })
}

pub(crate) async fn list(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
) -> Json<serde_json::Value> {
    state.requests.release_stale();
    let mut requests = lock(&state.requests.saved).requests.clone();
    requests.reverse();
    requests.truncate(LISTED_REQUESTS);
    let admin = is_admin(&state, session.as_ref().map(|session| &session.0));
    Json(json!({ "admin": admin, "requests": requests }))
}

pub(crate) async fn create(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Json(body): Json<NewRequest>,
) -> Response {
    let session = session.as_ref().map(|session| &session.0);
    let (Some(title), Some(artist)) = (clean(&body.title, MAX_TEXT), clean(&body.artist, MAX_TEXT))
    else {
        return refuse(StatusCode::BAD_REQUEST, "title and artist are required");
    };
    let reference_url = body.reference_url.filter(|url| !url.trim().is_empty());
    if let Some(url) = &reference_url {
        let allowed = url.len() <= MAX_URL
            && https_host(url).is_some_and(|host| REFERENCE_HOSTS.contains(&host));
        if !allowed {
            return refuse(
                StatusCode::BAD_REQUEST,
                "the link must be a YouTube Music, YouTube or Spotify address",
            );
        }
    }
    let cover_url = body.cover_url.filter(|url| {
        url.len() <= MAX_URL
            && https_host(url).is_some_and(|host| host.ends_with(COVER_HOST_SUFFIX))
    });

    // An administrator's request (or any on a server without sign-in) needs no second look.
    let status = if is_admin(&state, session) {
        Status::Approved
    } else {
        Status::Pending
    };
    let request = SongRequest {
        id: Uuid::new_v4(),
        created: now(),
        requested_by: requester(&state, session),
        title,
        artist,
        album: clean(&body.album, MAX_TEXT).unwrap_or_default(),
        genre: body.genre.and_then(|genre| clean(&genre, MAX_TEXT)),
        year: body.year,
        cover_url,
        reference_url,
        status,
        node: None,
        node_name: None,
        message: None,
        file: None,
        list: None,
    };

    if store_request(&state, &request) {
        Json(request).into_response()
    } else {
        refuse(StatusCode::TOO_MANY_REQUESTS, "too many open requests")
    }
}

/// `approve`, `reject`, `retry` (administrator) and `cancel` (the requester or an administrator).
pub(crate) async fn decide(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path((id, action)): Path<(Uuid, String)>,
) -> Response {
    let session = session.as_ref().map(|session| &session.0);
    let admin = is_admin(&state, session);
    let me = requester(&state, session);
    let outcome = state.requests.update(|saved| {
        let index = saved.requests.iter().position(|request| request.id == id)?;
        let request = &mut saved.requests[index];
        let allowed = match action.as_str() {
            "approve" => admin && request.status == Status::Pending,
            "reject" => admin && matches!(request.status, Status::Pending | Status::Approved),
            "retry" => admin && request.status == Status::Failed,
            "cancel" => (admin || request.requested_by == me) && !request.status.held(),
            _ => false,
        };
        if !allowed {
            return Some(Err(()));
        }
        if action == "cancel" {
            saved.requests.remove(index);
            return Some(Ok(None));
        }
        request.status = if action == "reject" {
            Status::Rejected
        } else {
            Status::Approved
        };
        request.message = None;
        Some(Ok(Some(request.clone())))
    });
    match outcome {
        None => refuse(StatusCode::NOT_FOUND, "request not found"),
        Some(Err(())) => refuse(StatusCode::FORBIDDEN, "not allowed for this request"),
        Some(Ok(Some(request))) => Json(request).into_response(),
        Some(Ok(None)) => StatusCode::NO_CONTENT.into_response(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NodeView {
    id: Uuid,
    name: String,
    created: u64,
    online: bool,
    version: String,
    ai_ready: bool,
    busy: Option<Uuid>,
}

pub(crate) async fn nodes(State(state): State<AppState>) -> Json<Vec<NodeView>> {
    let records = lock(&state.requests.saved).nodes.clone();
    let presence = lock(&state.requests.presence).clone();
    Json(
        records
            .into_iter()
            .map(|node| {
                let seen = presence.get(&node.id).cloned().unwrap_or_default();
                NodeView {
                    online: state.requests.online(node.id),
                    id: node.id,
                    name: node.name,
                    created: node.created,
                    version: seen.version,
                    ai_ready: seen.ai_ready,
                    busy: seen.busy,
                }
            })
            .collect(),
    )
}

#[derive(Deserialize)]
pub(crate) struct NewNode {
    name: String,
}

/// Mints the token a Studio uses from now on. It is shown once and only its hash is kept.
pub(crate) async fn mint_token(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Json(body): Json<NewNode>,
) -> Response {
    if !is_admin(&state, session.as_ref().map(|session| &session.0)) {
        return refuse(StatusCode::FORBIDDEN, "administrator only");
    }
    let Some(name) = clean(&body.name, 60) else {
        return refuse(StatusCode::BAD_REQUEST, "a name is required");
    };
    let mut secret = [0u8; 32];
    OsRng.fill_bytes(&mut secret);
    let token = format!("sabia-node-{}", URL_SAFE_NO_PAD.encode(secret));
    let id = Uuid::new_v4();
    state.requests.update(|saved| {
        saved.nodes.push(NodeRecord {
            id,
            name,
            token_hash: blake3::hash(token.as_bytes()).to_hex().to_string(),
            created: now(),
        });
    });
    Json(json!({ "nodeId": id, "token": token })).into_response()
}

pub(crate) async fn revoke(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path(id): Path<Uuid>,
) -> Response {
    if !is_admin(&state, session.as_ref().map(|session| &session.0)) {
        return refuse(StatusCode::FORBIDDEN, "administrator only");
    }
    state
        .requests
        .update(|saved| saved.nodes.retain(|node| node.id != id));
    lock(&state.requests.presence).remove(&id);
    StatusCode::NO_CONTENT.into_response()
}

#[derive(Clone, Copy)]
pub(crate) struct NodeId(Uuid);

/// Gate for the routes a Studio calls with its node token.
pub(crate) async fn require_node(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let node = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .and_then(|token| state.requests.node_for_token(token.trim()));
    let Some(node) = node else {
        return refuse(StatusCode::UNAUTHORIZED, "unknown node");
    };
    request.extensions_mut().insert(NodeId(node));
    next.run(request).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Heartbeat {
    version: String,
    ai_ready: bool,
    busy: Option<Uuid>,
}

pub(crate) async fn node_heartbeat(
    State(state): State<AppState>,
    Extension(NodeId(node)): Extension<NodeId>,
    Json(body): Json<Heartbeat>,
) -> StatusCode {
    lock(&state.requests.presence).insert(
        node,
        Presence {
            seen: Some(Instant::now()),
            version: body.version.chars().take(40).collect(),
            ai_ready: body.ai_ready,
            busy: body.busy,
        },
    );
    StatusCode::NO_CONTENT
}

/// Approved requests waiting for a node, and the ones this node already holds.
pub(crate) async fn node_requests(
    State(state): State<AppState>,
    Extension(NodeId(node)): Extension<NodeId>,
) -> Json<Vec<SongRequest>> {
    state.requests.release_stale();
    let requests = lock(&state.requests.saved).requests.clone();
    Json(
        requests
            .into_iter()
            .filter(|request| {
                request.status == Status::Approved
                    || (request.node == Some(node) && request.status.held())
            })
            .collect(),
    )
}

#[derive(Deserialize, Default)]
pub(crate) struct Note {
    #[serde(default)]
    message: Option<String>,
}

/// `claim`, `progress`, `fail` and `release` a request this node works on.
pub(crate) async fn node_action(
    State(state): State<AppState>,
    Extension(NodeId(node)): Extension<NodeId>,
    Path((id, action)): Path<(Uuid, String)>,
    note: Option<Json<Note>>,
) -> Response {
    let message = note
        .and_then(|Json(note)| note.message)
        .map(|text| text.chars().take(MAX_TEXT).collect::<String>());
    let name = lock(&state.requests.saved)
        .nodes
        .iter()
        .find(|record| record.id == node)
        .map(|record| record.name.clone());
    let outcome = state.requests.update(|saved| {
        let request = saved.requests.iter_mut().find(|request| request.id == id)?;
        let mine = request.node == Some(node) && request.status.held();
        match action.as_str() {
            "claim" if request.status == Status::Approved => {
                request.status = Status::Claimed;
                request.node = Some(node);
                request.node_name = name;
                request.message = None;
            }
            "progress" if mine => {
                request.status = Status::Processing;
                request.message = message;
            }
            "fail" if mine => {
                request.status = Status::Failed;
                request.message = message.or_else(|| Some("O processamento falhou.".into()));
            }
            "release" if mine => {
                request.status = Status::Approved;
                request.node = None;
                request.node_name = None;
                request.message = None;
            }
            _ => return Some(Err(())),
        }
        Some(Ok(request.clone()))
    });
    match outcome {
        None => refuse(StatusCode::NOT_FOUND, "request not found"),
        Some(Err(())) => refuse(
            StatusCode::CONFLICT,
            "the request is not in a state that allows this",
        ),
        Some(Ok(request)) => Json(request).into_response(),
    }
}

fn slug(text: &str) -> String {
    let mut out = String::new();
    for character in text.chars() {
        if character.is_ascii_alphanumeric() {
            out.push(character.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let trimmed = out.trim_end_matches('-');
    if trimmed.is_empty() {
        "song".to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

fn library_folder() -> Result<PathBuf, Fail> {
    match app_core::AppConfig::load().library_source {
        Some(app_core::LibrarySource::Folder { path }) => Ok(path),
        _ => Err((
            StatusCode::CONFLICT,
            "the library of this server is not a folder, so songs cannot be added",
        )),
    }
}

/// Writes an uploaded `.nge` into the library after checking it opens as one.
/// Returns where it was stored, relative to the library folder.
async fn receive_bundle(body: Body, hint: &str, replace: Option<String>) -> Result<String, Fail> {
    let folder = library_folder()?;
    let dir = folder.join("Studio");
    tokio::fs::create_dir_all(&dir).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "cannot write to the library",
        )
    })?;
    let temp = dir.join(format!(".upload-{}.part", Uuid::new_v4()));

    let stored = write_upload(body, &temp).await;
    let valid = match stored {
        Ok(()) => {
            let check = temp.clone();
            // The whole bundle is checked (entries, hashes, stored without compression), so a
            // broken upload is refused now instead of failing when the library indexes it.
            tokio::task::spawn_blocking(move || {
                app_core::nge_format::NgeFile::open(&check)
                    .and_then(|bundle| bundle.validate().map(|()| bundle.extension()))
                    .ok()
            })
            .await
            .unwrap_or(None)
        }
        Err(response) => {
            let _ = tokio::fs::remove_file(&temp).await;
            return Err(response);
        }
    };
    let Some(extension) = valid else {
        let _ = tokio::fs::remove_file(&temp).await;
        return Err((
            StatusCode::BAD_REQUEST,
            "the file is not a Sabiá song bundle",
        ));
    };

    let target = dir.join(format!(
        "{}-{}.{extension}",
        slug(hint),
        &Uuid::new_v4().simple().to_string()[..8]
    ));
    tokio::fs::rename(&temp, &target)
        .await
        .map_err(|_| (StatusCode::INTERNAL_SERVER_ERROR, "cannot store the song"))?;
    // A song sent to update one the server has takes its place; if that cannot be done the new
    // one is simply added, and the scan below indexes it.
    if let Some(old) = replace {
        let new = target.clone();
        let _ = tokio::task::spawn_blocking(move || app_core::replace_song_file(&old, &new)).await;
    }
    // So the song shows up in the library right away instead of at the next scan.
    app_core::start_scan();
    Ok(target
        .strip_prefix(&folder)
        .unwrap_or(&target)
        .to_string_lossy()
        .into_owned())
}

async fn write_upload(body: Body, temp: &FsPath) -> Result<(), Fail> {
    let broken = || (StatusCode::BAD_REQUEST, "the upload was interrupted");
    let mut file = tokio::fs::File::create(temp).await.map_err(|_| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "cannot write to the library",
        )
    })?;
    let mut stream = body.into_data_stream();
    let mut total = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| broken())?;
        total += chunk.len() as u64;
        if total > MAX_UPLOAD {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "the song is too large"));
        }
        file.write_all(&chunk).await.map_err(|_| broken())?;
    }
    file.flush().await.map_err(|_| broken())
}

/// The finished song for a request this node holds.
pub(crate) async fn node_complete(
    State(state): State<AppState>,
    Extension(NodeId(node)): Extension<NodeId>,
    Path(id): Path<Uuid>,
    Query(query): Query<UploadQuery>,
    request: Request,
) -> Response {
    let hint = {
        let saved = lock(&state.requests.saved);
        let held = saved.requests.iter().find(|candidate| {
            candidate.id == id && candidate.node == Some(node) && candidate.status.held()
        });
        match held {
            Some(found) => format!("{} {}", found.artist, found.title),
            None => return refuse(StatusCode::CONFLICT, "this node does not hold the request"),
        }
    };
    match receive_bundle(request.into_body(), &hint, query.replace).await {
        Ok(file) => {
            state.requests.update(|saved| {
                if let Some(found) = saved
                    .requests
                    .iter_mut()
                    .find(|candidate| candidate.id == id)
                {
                    found.status = Status::Done;
                    found.file = Some(file.clone());
                    found.message = None;
                }
            });
            Json(json!({ "file": file })).into_response()
        }
        Err(fail) => refuse(fail.0, fail.1),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ServerSong {
    file_hash: String,
    title: String,
    artist: String,
    album: String,
    /// The hash of the audio the song was made from, which does not change when it is updated.
    source: Option<String>,
    /// When the song was last exported from Studio (Unix seconds); 0 for older bundles.
    revision: u64,
}

const SONGS_PAGE: usize = 500;

/// The songs this server can already play (processed ones), so a Studio does not make or send them again.
/// Every processed song of the library.
fn library_songs() -> Vec<ServerSong> {
    let mut songs = Vec::new();
    loop {
        let page = app_core::SongsStore::load(&app_core::LoadSongsParams {
            search: None,
            filters: app_core::LibraryMenuFilters {
                status: Some("analyzed".into()),
                ..Default::default()
            },
            sort: None,
            skip: songs.len(),
            take: SONGS_PAGE,
        });
        let fetched = page.processed.len();
        songs.extend(page.processed.into_iter().map(|song| {
            let identity = app_core::nge_identity(&song.path);
            ServerSong {
                file_hash: song.file_hash,
                title: song.title,
                artist: song.artist,
                album: song.album,
                revision: identity.as_ref().map_or(0, |(_, revision)| *revision),
                source: identity.map(|(source, _)| source),
            }
        }));
        if fetched < SONGS_PAGE {
            return songs;
        }
    }
}

/// The songs this server can already play (processed ones), so a Studio does not make or send them again.
pub(crate) async fn node_songs() -> Response {
    match tokio::task::spawn_blocking(library_songs).await {
        Ok(songs) => Json(songs).into_response(),
        Err(_) => refuse(StatusCode::INTERNAL_SERVER_ERROR, "cannot list the library"),
    }
}

#[derive(Deserialize)]
pub(crate) struct UploadQuery {
    name: Option<String>,
    /// The `fileHash` of a song of the library that this one updates.
    replace: Option<String>,
}

/// A song made in Studio that is not tied to a request.
pub(crate) async fn node_upload(Query(query): Query<UploadQuery>, request: Request) -> Response {
    let hint = query.name.unwrap_or_else(|| "song".to_string());
    match receive_bundle(request.into_body(), &hint, query.replace).await {
        Ok(file) => Json(json!({ "file": file })).into_response(),
        Err(fail) => refuse(fail.0, fail.1),
    }
}
