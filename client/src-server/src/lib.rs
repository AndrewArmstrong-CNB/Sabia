#[cfg(feature = "auth")]
mod auth;
mod backgrounds;
mod bootstrap;
mod commands;
mod events;
mod jukebox;
mod media;
mod remote;
mod state;
mod static_files;
mod ws;

#[cfg(feature = "auth")]
pub use auth::AuthConfig;
pub use events::EventBus;
pub use state::{AppState, RemoteAddress};

use axum::{
    extract::DefaultBodyLimit,
    middleware,
    routing::{any, get, post},
    Json, Router,
};

/// Full self-hosted surface: every command, media, and the embedded frontend.
///
/// The desktop adapter does not mount this router — it only mounts the remote
/// (LAN) surface built in [`remote_router`], so no phone can reach `/api/cmd`
/// for commands the queue page does not need.
pub fn router(state: AppState) -> Router {
    let body_limit = app_core::MAX_BACKGROUND_UPLOAD_BYTES as usize + 64 * 1024;

    let protected = Router::new()
        .route("/api/bootstrap", get(bootstrap::handle))
        .route("/api/remote", get(handle_remote_info))
        .route("/api/cmd/:name", post(commands::handle_cmd))
        .route(
            "/api/backgrounds/upload",
            post(backgrounds::handle_upload).layer(DefaultBodyLimit::max(body_limit)),
        )
        .route("/api/asset", get(media::handle_asset))
        .route("/media/:hash/:kind", get(media::handle_hashed))
        .route("/ws", any(ws::handle_upgrade));

    let app = auth_routes(protect(protected, &state), &state);

    app.fallback(static_files::handle).with_state(state)
}

/// LAN phone surface: the queue page plus the handful of commands it needs.
/// Every request must carry the pairing token as a cookie, header, or `?t=`.
pub fn remote_router(state: AppState) -> Router {
    Router::new()
        .route("/", get(|| async { axum::response::Redirect::to("/q") }))
        .route("/api/cmd/:name", post(commands::handle_remote_cmd))
        .route("/api/asset", get(media::handle_remote_asset))
        .route("/ws", any(ws::handle_upgrade))
        .fallback(static_files::handle)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            remote::require_token,
        ))
        .with_state(state)
}

#[cfg(feature = "auth")]
fn protect(routes: Router<AppState>, state: &AppState) -> Router<AppState> {
    routes.route_layer(middleware::from_fn_with_state(
        state.clone(),
        auth::require_session,
    ))
}

#[cfg(not(feature = "auth"))]
fn protect(routes: Router<AppState>, _state: &AppState) -> Router<AppState> {
    routes
}

#[cfg(feature = "auth")]
fn auth_routes(app: Router<AppState>, state: &AppState) -> Router<AppState> {
    let app = app.route("/api/auth/status", get(auth::status));

    if state.auth().is_some() {
        app.nest("/api/auth", auth::router())
    } else {
        app
    }
}

#[cfg(not(feature = "auth"))]
fn auth_routes(app: Router<AppState>, _state: &AppState) -> Router<AppState> {
    app.route(
        "/api/auth/status",
        get(|| async { Json(serde_json::json!({ "enabled": false })) }),
    )
}

/// Self-hosted answers from the request that asked, so a phone gets an address
/// it can actually resolve. Signed-in users get a link that pairs the phone.
async fn handle_remote_info(
    axum::extract::State(state): axum::extract::State<AppState>,
    #[cfg(feature = "auth")] session: Option<axum::Extension<auth::SessionUser>>,
    headers: axum::http::HeaderMap,
) -> Json<app_core::RemoteInfo> {
    #[cfg(feature = "auth")]
    if let Some(axum::Extension(session)) = session {
        return Json(state.remote_info_for_user(&headers, session.user));
    }

    Json(state.remote_info_for(&headers))
}
