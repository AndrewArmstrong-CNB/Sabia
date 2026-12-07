//! Playlists administrators make for everyone: they are saved in the library database (so the
//! library menu, the TV and the phones list them like any other playlist) and survive rescans.
//!
//! Everyone signed in can read them; only administrators create, change or delete them.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::{auth::SessionUser, requests::is_admin, state::AppState};

const MAX_NAME: usize = 80;
const MAX_PLAYLISTS: usize = 200;
const MAX_SONGS: usize = 5000;
const ID_PREFIX: &str = "sabia:";

fn refuse(status: StatusCode, message: &str) -> Response {
    (status, message.to_string()).into_response()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PlaylistView {
    id: String,
    name: String,
    file_hashes: Vec<String>,
}

fn views() -> Result<Vec<PlaylistView>, Response> {
    app_core::list_managed_playlists()
        .map(|all| {
            all.into_iter()
                .map(|playlist| PlaylistView {
                    id: playlist.id,
                    name: playlist.name,
                    file_hashes: playlist.file_hashes,
                })
                .collect()
        })
        .map_err(|_| {
            refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "cannot read the playlists",
            )
        })
}

pub(crate) async fn list(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
) -> Response {
    let admin = is_admin(&state, session.as_ref().map(|session| &session.0));
    match tokio::task::spawn_blocking(views).await {
        Ok(Ok(playlists)) => {
            Json(json!({ "admin": admin, "playlists": playlists })).into_response()
        }
        Ok(Err(response)) => response,
        Err(_) => refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "cannot read the playlists",
        ),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Change {
    name: Option<String>,
    /// The whole new song list, in order. Left out, the songs stay as they are.
    file_hashes: Option<Vec<String>>,
}

fn clean_name(name: &str) -> Result<String, Response> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME {
        return Err(refuse(
            StatusCode::BAD_REQUEST,
            "the name must have 1 to 80 characters",
        ));
    }
    Ok(name.to_string())
}

/// Creates a playlist (`id` is chosen here) or, with an id, changes an existing one.
async fn save(
    state: &AppState,
    session: Option<Extension<SessionUser>>,
    id: Option<String>,
    body: Change,
) -> Response {
    if !is_admin(state, session.as_ref().map(|session| &session.0)) {
        return refuse(StatusCode::FORBIDDEN, "administrators only");
    }
    if body
        .file_hashes
        .as_ref()
        .is_some_and(|hashes| hashes.len() > MAX_SONGS)
    {
        return refuse(StatusCode::BAD_REQUEST, "too many songs");
    }
    let name = match body.name.as_deref().map(clean_name).transpose() {
        Ok(name) => name,
        Err(response) => return response,
    };
    let work = tokio::task::spawn_blocking(move || -> Result<PlaylistView, Response> {
        let existing = views()?;
        let current = id
            .as_ref()
            .map(|id| {
                existing
                    .iter()
                    .find(|playlist| &playlist.id == id)
                    .ok_or_else(|| refuse(StatusCode::NOT_FOUND, "playlist not found"))
            })
            .transpose()?;
        if current.is_none() && existing.len() >= MAX_PLAYLISTS {
            return Err(refuse(StatusCode::TOO_MANY_REQUESTS, "too many playlists"));
        }
        let name = match (name, current) {
            (Some(name), _) => name,
            (None, Some(current)) => current.name.clone(),
            (None, None) => return Err(refuse(StatusCode::BAD_REQUEST, "a name is needed")),
        };
        let file_hashes = body
            .file_hashes
            .or_else(|| current.map(|current| current.file_hashes.clone()))
            .unwrap_or_default();
        let id = id.unwrap_or_else(|| format!("{ID_PREFIX}{}", Uuid::new_v4()));
        app_core::save_managed_playlist(&id, &name, &file_hashes).map_err(|_| {
            refuse(
                StatusCode::INTERNAL_SERVER_ERROR,
                "could not save the playlist",
            )
        })?;
        Ok(PlaylistView {
            id,
            name,
            file_hashes,
        })
    })
    .await;
    match work {
        Ok(Ok(view)) => Json(view).into_response(),
        Ok(Err(response)) => response,
        Err(_) => refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "could not save the playlist",
        ),
    }
}

pub(crate) async fn create(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Json(body): Json<Change>,
) -> Response {
    save(&state, session, None, body).await
}

pub(crate) async fn update(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path(id): Path<String>,
    Json(body): Json<Change>,
) -> Response {
    if !id.starts_with(ID_PREFIX) {
        return refuse(StatusCode::NOT_FOUND, "playlist not found");
    }
    save(&state, session, Some(id), body).await
}

pub(crate) async fn remove(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Path(id): Path<String>,
) -> Response {
    if !is_admin(&state, session.as_ref().map(|session| &session.0)) {
        return refuse(StatusCode::FORBIDDEN, "administrators only");
    }
    if !id.starts_with(ID_PREFIX) {
        return refuse(StatusCode::NOT_FOUND, "playlist not found");
    }
    match tokio::task::spawn_blocking(move || app_core::delete_managed_playlist(&id)).await {
        Ok(Ok(())) => StatusCode::NO_CONTENT.into_response(),
        _ => refuse(
            StatusCode::INTERNAL_SERVER_ERROR,
            "could not delete the playlist",
        ),
    }
}
