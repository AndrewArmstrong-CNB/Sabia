use app_api::CommandError;
#[cfg(feature = "auth")]
use axum::Extension;
use axum::{
    extract::{Path as AxumPath, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::Value;

#[cfg(feature = "auth")]
use crate::auth::SessionUser;
use crate::remote::REMOTE_COMMANDS;
use crate::state::AppState;

pub(crate) struct ApiError(CommandError);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status =
            StatusCode::from_u16(self.0.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        (status, self.0.to_string()).into_response()
    }
}

pub(crate) async fn handle_cmd(
    State(state): State<AppState>,
    #[cfg(feature = "auth")] session: Option<Extension<SessionUser>>,
    AxumPath(name): AxumPath<String>,
    body: Option<Json<Value>>,
) -> Response {
    let payload = body.map(|Json(value)| value).unwrap_or(Value::Null);

    // With sign-in on, profile commands act on the signed-in user's own profiles.
    #[cfg(feature = "auth")]
    let payload = match crate::auth::scope_command(&state, session, &name, payload) {
        Ok(payload) => payload,
        Err(response) => return *response,
    };

    match app_api::dispatch(state.commands.clone(), &name, payload).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => ApiError(error).into_response(),
    }
}

/// Same dispatch as [`handle_cmd`], restricted to [`REMOTE_COMMANDS`].
/// Rejecting unknown names here (rather than only hiding them in the phone UI)
/// keeps the LAN surface honest when someone pokes the endpoint by hand.
pub(crate) async fn handle_remote_cmd(
    State(state): State<AppState>,
    AxumPath(name): AxumPath<String>,
    body: Option<Json<Value>>,
) -> Response {
    if !REMOTE_COMMANDS.contains(&name.as_str()) {
        return (
            StatusCode::FORBIDDEN,
            "command is not available to remote clients",
        )
            .into_response();
    }

    let payload = body.map(|Json(value)| value).unwrap_or(Value::Null);
    match app_api::dispatch(state.commands.clone(), &name, payload).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => ApiError(error).into_response(),
    }
}
