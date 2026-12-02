use app_api::CommandError;
use axum::Extension;
use axum::{
    extract::{Path as AxumPath, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::Value;

use crate::auth::SessionUser;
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
    session: Option<Extension<SessionUser>>,
    headers: HeaderMap,
    AxumPath(name): AxumPath<String>,
    body: Option<Json<Value>>,
) -> Response {
    let scope = crate::tv::requested_scope(session.as_ref().map(|session| &session.0), &headers);
    let commands = match state.commands_for(scope.as_deref()) {
        Ok(commands) => commands,
        Err(message) => return (StatusCode::NOT_FOUND, message).into_response(),
    };
    let payload = body.map(|Json(value)| value).unwrap_or(Value::Null);

    // With sign-in on, profile commands act on the signed-in user's own profiles.
    let payload = match crate::auth::scope_command(&state, session, &name, payload) {
        Ok(payload) => payload,
        Err(response) => return *response,
    };

    match app_api::dispatch(commands, &name, payload).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => ApiError(error).into_response(),
    }
}
