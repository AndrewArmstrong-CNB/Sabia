mod auth;
mod backgrounds;
mod bootstrap;
mod commands;
mod events;
mod flags;
mod jukebox;
mod media;
mod playlists;
mod remote;
mod requests;
mod state;
mod static_files;
mod tv;
mod ws;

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
        .route("/api/requests", get(requests::list).post(requests::create))
        .route("/api/requests/:id/:action", post(requests::decide))
        .route(
            "/api/nodes",
            get(requests::nodes).post(requests::mint_token),
        )
        .route("/api/nodes/:id", axum::routing::delete(requests::revoke))
        .route("/api/song-flags", get(flags::list).post(flags::create))
        .route("/api/song-flags/:id/:action", post(flags::close))
        .route(
            "/api/songs/:hash",
            axum::routing::delete(flags::delete_song),
        )
        .route(
            "/api/wish-lists",
            get(requests::wishes::list_all).post(requests::wishes::create_list),
        )
        .route(
            "/api/wish-lists/:id",
            axum::routing::put(requests::wishes::edit_list)
                .delete(requests::wishes::delete_list),
        )
        .route(
            "/api/playlists",
            get(playlists::list).post(playlists::create),
        )
        .route(
            "/api/playlists/:id",
            axum::routing::put(playlists::update).delete(playlists::remove),
        )
        .route("/api/tv", get(tv::handle_list))
        .route("/api/tv/heartbeat", post(tv::handle_heartbeat))
        .route("/ws", any(ws::handle_upgrade));

    let node = Router::new()
        .route("/api/node/heartbeat", post(requests::node_heartbeat))
        .route("/api/node/requests", get(requests::node_requests))
        .route(
            "/api/node/requests/:id/:action",
            post(requests::node_action),
        )
        .route(
            "/api/node/requests/:id/complete",
            post(requests::node_complete).layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/node/songs",
            get(requests::node_songs)
                .post(requests::node_upload)
                .layer(DefaultBodyLimit::disable()),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            requests::require_node,
        ));

    // What guests of an invite list use: no account, only the list's code.
    let wishes = Router::new()
        .route("/pedir", get(requests::wishes::page))
        .route("/pedir/", get(requests::wishes::page))
        .route("/api/wish/join", post(requests::wishes::join))
        .route("/api/wish/profile", post(requests::wishes::profile))
        .route("/api/wish/search", post(requests::wishes::search))
        .route("/api/wish/request", post(requests::wishes::ask))
        .route("/api/wish/mine", post(requests::wishes::mine));

    let app = auth_routes(protect(protected, &state), &state)
        .merge(node)
        .merge(wishes);

    app.fallback_service(static_files::service())
        .with_state(state)
}

fn protect(routes: Router<AppState>, state: &AppState) -> Router<AppState> {
    routes.route_layer(middleware::from_fn_with_state(
        state.clone(),
        auth::require_session,
    ))
}

fn auth_routes(app: Router<AppState>, state: &AppState) -> Router<AppState> {
    let app = app.route("/api/auth/status", get(auth::status));

    if state.auth().is_some() {
        app.nest("/api/auth", auth::router())
    } else {
        app
    }
}

/// Self-hosted answers from the request that asked, so a phone gets an address
/// it can actually resolve. Signed-in users get a link that pairs the phone.
async fn handle_remote_info(
    axum::extract::State(state): axum::extract::State<AppState>,
    session: Option<axum::Extension<auth::SessionUser>>,
    headers: axum::http::HeaderMap,
) -> Json<app_core::RemoteInfo> {
    let scope = tv::requested_scope(session.as_ref().map(|session| &session.0), &headers)
        .filter(|id| state.tv_exists(id));

    if let Some(axum::Extension(session)) = session {
        return Json(state.remote_info_for_user(&headers, session.user, scope.as_deref()));
    }

    Json(state.remote_info_for(&headers, scope.as_deref()))
}
