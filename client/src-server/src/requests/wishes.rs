//! Invite lists: an administrator opens a list with a name and a code, guests join
//! with the code, pick (or create) a profile that is only a name, search the
//! catalogue and ask for songs. A song the library already has is flagged before
//! it is asked for. The requests land in the same queue the Studio nodes serve.

use std::{
    collections::VecDeque,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    Extension, Json,
};
use rand::Rng;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use super::{
    clean, https_host, is_admin, library_songs, lock, now, refuse, store_request, SongRequest,
    Status, COVER_HOST_SUFFIX, MAX_TEXT, MAX_URL,
};
use crate::{auth::SessionUser, state::AppState};

const MAX_LISTS: usize = 100;
const MAX_PROFILES: usize = 200;
const MAX_NAME: usize = 40;
const MAX_OPEN_PER_PROFILE: usize = 10;
const SHOWN_REQUESTS: usize = 100;
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH: usize = 6;
const LIBRARY_FRESH: Duration = Duration::from_secs(30);
/// Wrong codes tolerated per minute, across everyone, before guesses are refused.
const MISSES_PER_MINUTE: usize = 20;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WishList {
    id: Uuid,
    name: String,
    /// Upper-case letters and digits only.
    code: String,
    created: u64,
    /// Requests from this list go straight to the Studio instead of waiting for an administrator.
    auto_approve: bool,
    #[serde(default)]
    profiles: Vec<String>,
}

type Library = Arc<Vec<(String, String)>>;

/// The invite lists, kept in `wish-lists.json` in the data folder.
pub(crate) struct WishStore {
    path: PathBuf,
    lists: Mutex<Vec<WishList>>,
    misses: Mutex<VecDeque<Instant>>,
    library: Mutex<Option<(Instant, Library)>>,
}

impl WishStore {
    pub(crate) fn load(path: PathBuf) -> Self {
        let lists = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                tracing::error!("wish-lists.json is corrupt; it was set aside and a new one started");
                let _ = fs::rename(&path, path.with_extension("json.corrupt"));
                Vec::new()
            }),
            Err(_) => Vec::new(),
        };
        Self {
            path,
            lists: Mutex::new(lists),
            misses: Mutex::new(VecDeque::new()),
            library: Mutex::new(None),
        }
    }

    fn update<R>(&self, change: impl FnOnce(&mut Vec<WishList>) -> R) -> R {
        let mut lists = lock(&self.lists);
        let out = change(&mut lists);
        let tmp = self.path.with_extension("json.tmp");
        let written = serde_json::to_vec_pretty(&*lists)
            .map_err(std::io::Error::other)
            .and_then(|bytes| fs::write(&tmp, bytes))
            .and_then(|()| fs::rename(&tmp, &self.path));
        if let Err(error) = written {
            tracing::warn!("could not save wish lists: {error}");
        }
        out
    }

    fn guessing_too_much(&self) -> bool {
        let mut misses = lock(&self.misses);
        while misses
            .front()
            .is_some_and(|at| at.elapsed() > Duration::from_secs(60))
        {
            misses.pop_front();
        }
        misses.len() >= MISSES_PER_MINUTE
    }

    fn note_miss(&self) {
        lock(&self.misses).push_back(Instant::now());
    }

    /// The songs the library has, as plain title and artist, kept for a short while.
    async fn library(&self) -> Library {
        let fresh = lock(&self.library)
            .as_ref()
            .filter(|(at, _)| at.elapsed() < LIBRARY_FRESH)
            .map(|(_, songs)| songs.clone());
        if let Some(songs) = fresh {
            return songs;
        }
        let songs: Library = Arc::new(
            tokio::task::spawn_blocking(library_songs)
                .await
                .unwrap_or_default()
                .into_iter()
                .map(|song| (plain(&song.title), plain(&song.artist)))
                .collect(),
        );
        *lock(&self.library) = Some((Instant::now(), songs.clone()));
        songs
    }
}

/// Lower-case letters and digits only, so spelling and punctuation do not hide a match.
fn plain(text: &str) -> String {
    text.chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn same_song(title: &str, artist: &str, other_title: &str, other_artist: &str) -> bool {
    if title.is_empty() || title != other_title {
        return false;
    }
    artist == other_artist
        || (!artist.is_empty()
            && !other_artist.is_empty()
            && (artist.contains(other_artist) || other_artist.contains(artist)))
}

fn clean_code(text: &str) -> Option<String> {
    let code: String = text
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .map(|character| character.to_ascii_uppercase())
        .collect();
    (4..=32).contains(&code.len()).then_some(code)
}

fn random_code() -> String {
    let mut random = rand::thread_rng();
    (0..CODE_LENGTH)
        .map(|_| char::from(CODE_ALPHABET[random.gen_range(0..CODE_ALPHABET.len())]))
        .collect()
}

#[allow(clippy::result_large_err)]
fn authenticate(state: &AppState, code: &str) -> Result<WishList, Response> {
    if state.wishes.guessing_too_much() {
        return Err(refuse(
            StatusCode::TOO_MANY_REQUESTS,
            "too many wrong codes; wait a minute",
        ));
    }
    let found = clean_code(code).and_then(|code| {
        lock(&state.wishes.lists)
            .iter()
            .find(|list| list.code == code)
            .cloned()
    });
    found.ok_or_else(|| {
        state.wishes.note_miss();
        refuse(StatusCode::NOT_FOUND, "invite not found")
    })
}

/// The spelling already in the list for a name, whatever the capitalisation.
fn known_profile(list: &WishList, name: &str) -> Option<String> {
    let wanted = name.trim().to_lowercase();
    list.profiles
        .iter()
        .find(|profile| profile.to_lowercase() == wanted)
        .cloned()
}

// ---- the page and what guests call ----

/// The page people open to ask for songs.
pub(crate) async fn page() -> Response {
    (
        [
            (header::CACHE_CONTROL, "no-store"),
            (header::REFERRER_POLICY, "no-referrer"),
        ],
        Html(include_str!("wishes.html")),
    )
        .into_response()
}

#[derive(Deserialize)]
pub(crate) struct Join {
    code: String,
}

pub(crate) async fn join(State(state): State<AppState>, Json(body): Json<Join>) -> Response {
    match authenticate(&state, &body.code) {
        Ok(list) => Json(json!({ "listName": list.name, "profiles": list.profiles })).into_response(),
        Err(response) => response,
    }
}

#[derive(Deserialize)]
pub(crate) struct NewProfile {
    code: String,
    name: String,
}

/// Picks a name for the list, creating it when nobody used it yet.
pub(crate) async fn profile(
    State(state): State<AppState>,
    Json(body): Json<NewProfile>,
) -> Response {
    let list = match authenticate(&state, &body.code) {
        Ok(list) => list,
        Err(response) => return response,
    };
    let Some(name) = clean(&body.name, MAX_NAME) else {
        return refuse(StatusCode::BAD_REQUEST, "a name is required");
    };
    if let Some(existing) = known_profile(&list, &name) {
        return Json(json!({ "name": existing, "profiles": list.profiles })).into_response();
    }
    let outcome = state.wishes.update(|lists| {
        let stored = lists.iter_mut().find(|stored| stored.id == list.id)?;
        if stored.profiles.len() >= MAX_PROFILES {
            return Some(Err(()));
        }
        stored.profiles.push(name.clone());
        stored.profiles.sort_by_key(|profile| profile.to_lowercase());
        Some(Ok(stored.profiles.clone()))
    });
    match outcome {
        None => refuse(StatusCode::NOT_FOUND, "invite not found"),
        Some(Err(())) => refuse(StatusCode::CONFLICT, "this list has too many profiles"),
        Some(Ok(profiles)) => Json(json!({ "name": name, "profiles": profiles })).into_response(),
    }
}

#[derive(Deserialize)]
pub(crate) struct Search {
    code: String,
    term: String,
}

#[derive(Serialize)]
struct Found {
    #[serde(flatten)]
    song: app_core::CatalogueResult,
    /// `library` (the server has it), `requested` (someone already asked) or `free`.
    state: &'static str,
}

fn is_open(status: Status) -> bool {
    !matches!(status, Status::Failed | Status::Rejected)
}

/// Looks the catalogue up and says, for each song, whether the server has it or it was already asked for.
pub(crate) async fn search(State(state): State<AppState>, Json(body): Json<Search>) -> Response {
    if let Err(response) = authenticate(&state, &body.code) {
        return response;
    }
    let term = body.term;
    let results = match tokio::task::spawn_blocking(move || app_core::search_catalogue(&term)).await
    {
        Ok(Ok(results)) => results,
        Ok(Err(message)) => return refuse(StatusCode::BAD_GATEWAY, &message),
        Err(_) => return refuse(StatusCode::INTERNAL_SERVER_ERROR, "search failed"),
    };
    let library = state.wishes.library().await;
    let asked: Vec<(String, String)> = lock(&state.requests.saved)
        .requests
        .iter()
        .filter(|request| is_open(request.status))
        .map(|request| (plain(&request.title), plain(&request.artist)))
        .collect();
    let found: Vec<Found> = results
        .into_iter()
        .map(|song| {
            let (title, artist) = (plain(&song.title), plain(&song.artist));
            let has = |songs: &[(String, String)]| {
                songs
                    .iter()
                    .any(|(other_title, other_artist)| same_song(&title, &artist, other_title, other_artist))
            };
            let state = if has(&library) {
                "library"
            } else if has(&asked) {
                "requested"
            } else {
                "free"
            };
            Found { song, state }
        })
        .collect();
    Json(found).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Ask {
    code: String,
    profile: String,
    title: String,
    artist: String,
    #[serde(default)]
    album: String,
    genre: Option<String>,
    year: Option<u16>,
    cover_url: Option<String>,
}

pub(crate) async fn ask(State(state): State<AppState>, Json(body): Json<Ask>) -> Response {
    let list = match authenticate(&state, &body.code) {
        Ok(list) => list,
        Err(response) => return response,
    };
    let Some(profile) = known_profile(&list, &body.profile) else {
        return refuse(StatusCode::BAD_REQUEST, "pick a profile first");
    };
    let (Some(title), Some(artist)) = (clean(&body.title, MAX_TEXT), clean(&body.artist, MAX_TEXT))
    else {
        return refuse(StatusCode::BAD_REQUEST, "title and artist are required");
    };
    let cover_url = body.cover_url.filter(|url| {
        url.len() <= MAX_URL
            && https_host(url).is_some_and(|host| host.ends_with(COVER_HOST_SUFFIX))
    });
    let (plain_title, plain_artist) = (plain(&title), plain(&artist));

    let library = state.wishes.library().await;
    if library
        .iter()
        .any(|(other_title, other_artist)| same_song(&plain_title, &plain_artist, other_title, other_artist))
    {
        return refuse(StatusCode::CONFLICT, "the server already has this song");
    }

    let requested_by = clean(&format!("{profile} · {}", list.name), MAX_TEXT).unwrap_or(profile);
    {
        let saved = lock(&state.requests.saved);
        let duplicate = saved.requests.iter().any(|request| {
            is_open(request.status)
                && same_song(&plain_title, &plain_artist, &plain(&request.title), &plain(&request.artist))
        });
        if duplicate {
            return refuse(StatusCode::CONFLICT, "this song was already requested");
        }
        let open = saved
            .requests
            .iter()
            .filter(|request| {
                request.list == Some(list.id)
                    && request.requested_by == requested_by
                    && !request.status.finished()
            })
            .count();
        if open >= MAX_OPEN_PER_PROFILE {
            return refuse(
                StatusCode::TOO_MANY_REQUESTS,
                "too many open requests for this profile",
            );
        }
    }

    let request = SongRequest {
        id: Uuid::new_v4(),
        created: now(),
        requested_by,
        title,
        artist,
        album: clean(&body.album, MAX_TEXT).unwrap_or_default(),
        genre: body.genre.and_then(|genre| clean(&genre, MAX_TEXT)),
        year: body.year,
        cover_url,
        reference_url: None,
        status: if list.auto_approve {
            Status::Approved
        } else {
            Status::Pending
        },
        node: None,
        node_name: None,
        message: None,
        file: None,
        list: Some(list.id),
    };
    if store_request(&state, &request) {
        Json(json!({ "id": request.id, "status": request.status })).into_response()
    } else {
        refuse(StatusCode::TOO_MANY_REQUESTS, "too many open requests")
    }
}

#[derive(Deserialize)]
pub(crate) struct Mine {
    code: String,
}

/// The requests made from this list, newest first.
pub(crate) async fn mine(State(state): State<AppState>, Json(body): Json<Mine>) -> Response {
    let list = match authenticate(&state, &body.code) {
        Ok(list) => list,
        Err(response) => return response,
    };
    state.requests.release_stale();
    let suffix = format!(" · {}", list.name);
    let requests: Vec<serde_json::Value> = lock(&state.requests.saved)
        .requests
        .iter()
        .rev()
        .filter(|request| request.list == Some(list.id))
        .take(SHOWN_REQUESTS)
        .map(|request| {
            json!({
                "id": request.id,
                "title": request.title,
                "artist": request.artist,
                "coverUrl": request.cover_url,
                "status": request.status,
                "by": request.requested_by.strip_suffix(&suffix).unwrap_or(&request.requested_by),
            })
        })
        .collect();
    Json(requests).into_response()
}

// ---- administrator ----

#[allow(clippy::result_large_err)]
fn admin_only(state: &AppState, session: Option<&Extension<SessionUser>>) -> Result<(), Response> {
    if is_admin(state, session.map(|session| &session.0)) {
        Ok(())
    } else {
        Err(refuse(StatusCode::FORBIDDEN, "administrator only"))
    }
}

pub(crate) async fn list_all(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
) -> Response {
    if let Err(response) = admin_only(&state, session.as_ref()) {
        return response;
    }
    let lists = lock(&state.wishes.lists).clone();
    let saved = lock(&state.requests.saved);
    let views: Vec<serde_json::Value> = lists
        .iter()
        .map(|list| {
            let requests = saved
                .requests
                .iter()
                .filter(|request| request.list == Some(list.id))
                .count();
            json!({
                "id": list.id,
                "name": list.name,
                "code": list.code,
                "created": list.created,
                "autoApprove": list.auto_approve,
                "profiles": list.profiles.len(),
                "requests": requests,
            })
        })
        .collect();
    Json(views).into_response()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ListEdit {
    name: Option<String>,
    code: Option<String>,
    auto_approve: Option<bool>,
}

pub(crate) async fn create_list(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Json(body): Json<ListEdit>,
) -> Response {
    if let Err(response) = admin_only(&state, session.as_ref()) {
        return response;
    }
    let Some(name) = body.name.as_deref().and_then(|name| clean(name, MAX_NAME)) else {
        return refuse(StatusCode::BAD_REQUEST, "a name is required");
    };
    let wanted = body.code.as_deref().filter(|code| !code.trim().is_empty());
    let code = match wanted {
        Some(code) => match clean_code(code) {
            Some(code) => Some(code),
            None => {
                return refuse(
                    StatusCode::BAD_REQUEST,
                    "the code needs 4 to 32 letters or digits",
                )
            }
        },
        None => None,
    };
    let list = state.wishes.update(|lists| {
        if lists.len() >= MAX_LISTS {
            return Err((StatusCode::TOO_MANY_REQUESTS, "too many lists"));
        }
        let taken = |code: &str, lists: &[WishList]| lists.iter().any(|list| list.code == code);
        let code = match code {
            Some(code) if taken(&code, lists) => {
                return Err((StatusCode::CONFLICT, "another list already uses this code"))
            }
            Some(code) => code,
            None => loop {
                let candidate = random_code();
                if !taken(&candidate, lists) {
                    break candidate;
                }
            },
        };
        let list = WishList {
            id: Uuid::new_v4(),
            name,
            code,
            created: now(),
            auto_approve: body.auto_approve.unwrap_or(true),
            profiles: Vec::new(),
        };
        lists.push(list.clone());
        Ok(list)
    });
    match list {
        Ok(list) => Json(list).into_response(),
        Err((status, message)) => refuse(status, message),
    }
}

pub(crate) async fn edit_list(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path(id): Path<Uuid>,
    Json(body): Json<ListEdit>,
) -> Response {
    if let Err(response) = admin_only(&state, session.as_ref()) {
        return response;
    }
    let name = match body.name.as_deref() {
        Some(name) => match clean(name, MAX_NAME) {
            Some(name) => Some(name),
            None => return refuse(StatusCode::BAD_REQUEST, "a name is required"),
        },
        None => None,
    };
    let code = match body.code.as_deref() {
        Some(code) => match clean_code(code) {
            Some(code) => Some(code),
            None => {
                return refuse(
                    StatusCode::BAD_REQUEST,
                    "the code needs 4 to 32 letters or digits",
                )
            }
        },
        None => None,
    };
    let outcome = state.wishes.update(|lists| {
        if let Some(code) = &code {
            if lists.iter().any(|list| list.id != id && &list.code == code) {
                return Err((StatusCode::CONFLICT, "another list already uses this code"));
            }
        }
        let list = lists
            .iter_mut()
            .find(|list| list.id == id)
            .ok_or((StatusCode::NOT_FOUND, "list not found"))?;
        if let Some(name) = name {
            list.name = name;
        }
        if let Some(code) = code {
            list.code = code;
        }
        if let Some(auto) = body.auto_approve {
            list.auto_approve = auto;
        }
        Ok(())
    });
    match outcome {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err((status, message)) => refuse(status, message),
    }
}

pub(crate) async fn delete_list(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path(id): Path<Uuid>,
) -> Response {
    if let Err(response) = admin_only(&state, session.as_ref()) {
        return response;
    }
    state.wishes.update(|lists| lists.retain(|list| list.id != id));
    StatusCode::NO_CONTENT.into_response()
}
