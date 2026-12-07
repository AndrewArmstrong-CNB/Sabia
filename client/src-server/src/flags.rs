//! Reports about songs in the library (wrong lyrics, bad timing, ...) and the
//! administrator-only removal of a song.
//!
//! Anyone signed in can flag a song; administrators see every flag, close them
//! and delete songs. Flags are kept in `song-flags.json` in the data folder.

use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::{
    auth::SessionUser,
    requests::{is_admin, requester},
    state::AppState,
};

const MAX_FLAGS: usize = 2000;
const MAX_NOTE: usize = 500;
const LISTED_FLAGS: usize = 500;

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

fn refuse(status: StatusCode, message: &str) -> Response {
    (status, message.to_string()).into_response()
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Reason {
    WrongLyrics,
    BadTiming,
    BadAudio,
    WrongInfo,
    Other,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Open,
    Resolved,
    Dismissed,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SongFlag {
    id: Uuid,
    created: u64,
    file_hash: String,
    title: String,
    artist: String,
    reason: Reason,
    note: String,
    flagged_by: String,
    status: Status,
    closed_by: Option<String>,
}

/// Song flags, kept in `song-flags.json` in the data folder.
pub(crate) struct FlagStore {
    path: PathBuf,
    flags: Mutex<Vec<SongFlag>>,
}

impl FlagStore {
    pub(crate) fn load(path: PathBuf) -> Self {
        let flags = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| {
                tracing::error!(
                    "song-flags.json is corrupt; it was set aside and a new one started"
                );
                let _ = fs::rename(&path, path.with_extension("json.corrupt"));
                Vec::new()
            }),
            Err(_) => Vec::new(),
        };
        Self {
            path,
            flags: Mutex::new(flags),
        }
    }

    fn update<R>(&self, change: impl FnOnce(&mut Vec<SongFlag>) -> R) -> R {
        let mut flags = lock(&self.flags);
        let out = change(&mut flags);
        let tmp = self.path.with_extension("json.tmp");
        let written = serde_json::to_vec_pretty(&*flags)
            .map_err(std::io::Error::other)
            .and_then(|bytes| fs::write(&tmp, bytes))
            .and_then(|()| fs::rename(&tmp, &self.path));
        if let Err(error) = written {
            tracing::warn!("could not save song flags: {error}");
        }
        out
    }
}

/// Administrators get every flag; everyone else only the ones they made.
pub(crate) async fn list(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
) -> Json<serde_json::Value> {
    let session = session.as_ref().map(|session| &session.0);
    let admin = is_admin(&state, session);
    let me = requester(&state, session);
    let mut flags: Vec<SongFlag> = lock(&state.flags.flags)
        .iter()
        .filter(|flag| admin || flag.flagged_by == me)
        .cloned()
        .collect();
    flags.reverse();
    flags.truncate(LISTED_FLAGS);
    Json(json!({ "admin": admin, "flags": flags }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NewFlag {
    file_hash: String,
    reason: Reason,
    #[serde(default)]
    note: String,
}

pub(crate) async fn create(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Json(body): Json<NewFlag>,
) -> Response {
    let session = session.as_ref().map(|session| &session.0);
    let note = body.note.trim().to_string();
    if note.chars().count() > MAX_NOTE {
        return refuse(StatusCode::BAD_REQUEST, "the note is too long");
    }
    let song = match app_core::find_song(&body.file_hash) {
        Ok(Some(song)) => song,
        Ok(None) => return refuse(StatusCode::NOT_FOUND, "song not found"),
        Err(_) => return refuse(StatusCode::INTERNAL_SERVER_ERROR, "cannot read the library"),
    };
    let me = requester(&state, session);

    let flag = SongFlag {
        id: Uuid::new_v4(),
        created: now(),
        file_hash: body.file_hash,
        title: song.title,
        artist: song.artist,
        reason: body.reason,
        note,
        flagged_by: me.clone(),
        status: Status::Open,
        closed_by: None,
    };
    let stored = state.flags.update(|flags| {
        // The same person reporting the same problem again would only add noise.
        if flags.iter().any(|existing| {
            existing.status == Status::Open
                && existing.file_hash == flag.file_hash
                && existing.flagged_by == me
                && existing.reason == flag.reason
        }) {
            return Err((StatusCode::CONFLICT, "you already reported this problem"));
        }
        if flags.len() >= MAX_FLAGS {
            let Some(oldest) = flags.iter().position(|flag| flag.status != Status::Open) else {
                return Err((StatusCode::TOO_MANY_REQUESTS, "too many open flags"));
            };
            flags.remove(oldest);
        }
        flags.push(flag.clone());
        Ok(())
    });
    match stored {
        Ok(()) => Json(flag).into_response(),
        Err((status, message)) => refuse(status, message),
    }
}

/// `resolve` (the problem was fixed) or `dismiss` (nothing to fix); administrators only.
pub(crate) async fn close(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path((id, action)): Path<(Uuid, String)>,
) -> Response {
    let session = session.as_ref().map(|session| &session.0);
    if !is_admin(&state, session) {
        return refuse(StatusCode::FORBIDDEN, "administrators only");
    }
    let status = match action.as_str() {
        "resolve" => Status::Resolved,
        "dismiss" => Status::Dismissed,
        _ => return refuse(StatusCode::NOT_FOUND, "unknown action"),
    };
    let me = requester(&state, session);
    let found = state.flags.update(|flags| {
        let Some(flag) = flags.iter_mut().find(|flag| flag.id == id) else {
            return false;
        };
        flag.status = status;
        flag.closed_by = Some(me);
        true
    });
    if found {
        StatusCode::NO_CONTENT.into_response()
    } else {
        refuse(StatusCode::NOT_FOUND, "flag not found")
    }
}

/// Deletes a song for good (administrators only) and closes its open flags.
pub(crate) async fn delete_song(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path(hash): Path<String>,
) -> Response {
    let session = session.as_ref().map(|session| &session.0);
    if !is_admin(&state, session) {
        return refuse(StatusCode::FORBIDDEN, "administrators only");
    }
    let target = hash.clone();
    let removed = tokio::task::spawn_blocking(move || app_core::delete_song(&target)).await;
    match removed {
        Ok(Ok(())) => {
            let me = requester(&state, session);
            state.flags.update(|flags| {
                for flag in flags
                    .iter_mut()
                    .filter(|flag| flag.file_hash == hash && flag.status == Status::Open)
                {
                    flag.status = Status::Resolved;
                    flag.closed_by = Some(me.clone());
                }
            });
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(Err(error)) => {
            tracing::warn!("could not delete song {hash}: {error}");
            refuse(StatusCode::CONFLICT, &error.to_string())
        }
        Err(_) => refuse(StatusCode::INTERNAL_SERVER_ERROR, "the deletion failed"),
    }
}
