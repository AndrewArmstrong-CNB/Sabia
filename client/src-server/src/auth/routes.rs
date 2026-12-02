use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::{ConnectInfo, Path, State},
    http::{HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use rand::rngs::OsRng;
use serde::Deserialize;
use serde_json::{json, Value};
use totp_rs::{Algorithm, Secret, TOTP};
use uuid::Uuid;
use webauthn_rs::prelude::{
    PublicKeyCredential, RegisterPublicKeyCredential, Webauthn, WebauthnBuilder,
};

use super::{constant_time_eq, lock, store::User, Auth, Pending};
use crate::state::AppState;

type Reply = Result<Response, Deny>;

/// Boxed so `Result<_, Deny>` stays small.
struct Deny(Box<Response>);

impl IntoResponse for Deny {
    fn into_response(self) -> Response {
        *self.0
    }
}

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route("/setup", post(setup))
        .route("/login", post(login))
        .route("/login/totp", post(login_totp))
        .route("/login/passkey/start", post(login_passkey_start))
        .route("/login/passkey/finish", post(login_passkey_finish))
        .route("/logout", post(logout))
        .route("/me", get(me))
        .route("/password", post(change_password))
        .route("/totp/begin", post(totp_begin))
        .route("/totp/confirm", post(totp_confirm))
        .route("/totp/disable", post(totp_disable))
        .route("/passkey/register/start", post(passkey_register_start))
        .route("/passkey/register/finish", post(passkey_register_finish))
        .route("/passkey/clear", post(passkey_clear))
        .route("/pair/redeem", post(redeem_pairing))
        .route("/users", get(list_users).post(create_user))
        .route("/users/:id", delete(delete_user))
        .route("/profiles", get(list_profiles).post(assign_profile))
}

pub(crate) async fn status(State(state): State<AppState>, headers: HeaderMap) -> Json<Value> {
    Json(match state.auth() {
        None => json!({ "enabled": false }),
        Some(auth) => json!({
            "enabled": true,
            "setupRequired": auth.read(|store| store.users.is_empty()),
            "authenticated": auth.session_of(&headers).is_some(),
        }),
    })
}

pub(super) fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
        .map_err(|e| e.to_string())
}

fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash).is_ok_and(|parsed| {
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok()
    })
}

async fn hash_async(password: String) -> Result<String, Deny> {
    tokio::task::spawn_blocking(move || hash_password(&password))
        .await
        .map_err(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "hashing failed"))?
        .map_err(|_| fail(StatusCode::INTERNAL_SERVER_ERROR, "hashing failed"))
}

async fn verify_async(password: String, hash: String) -> bool {
    tokio::task::spawn_blocking(move || verify_password(&password, &hash))
        .await
        .unwrap_or(false)
}

fn fail(status: StatusCode, message: &str) -> Deny {
    Deny(Box::new(
        (status, Json(json!({ "error": message }))).into_response(),
    ))
}

fn ok() -> Response {
    Json(json!({ "status": "ok" })).into_response()
}

fn server_error(message: String) -> Deny {
    tracing::error!("{message}");
    fail(StatusCode::INTERNAL_SERVER_ERROR, "internal error")
}

fn invalid_credentials() -> Deny {
    fail(StatusCode::UNAUTHORIZED, "invalid credentials")
}

fn valid_username(username: &str) -> bool {
    (1..=64).contains(&username.chars().count())
        && username == username.trim()
        && !username.chars().any(char::is_control)
}

fn valid_password(password: &str) -> bool {
    (10..=256).contains(&password.chars().count())
}

struct Ctx {
    auth: Arc<Auth>,
    headers: HeaderMap,
    /// Socket peer; the proxy when one is in front.
    peer: IpAddr,
    /// Real client per the trusted-proxy rules.
    ip: IpAddr,
}

impl Ctx {
    fn new(
        state: &AppState,
        addr: SocketAddr,
        headers: HeaderMap,
        method: &Method,
    ) -> Result<Self, Deny> {
        let auth = state
            .auth()
            .cloned()
            .ok_or_else(|| fail(StatusCode::NOT_FOUND, "authentication is not enabled"))?;
        let peer = addr.ip();
        if !auth.origin_allowed(&headers, method, peer) {
            return Err(fail(StatusCode::FORBIDDEN, "cross-origin request refused"));
        }
        let ip = auth.client_ip(&headers, peer);
        Ok(Self {
            auth,
            headers,
            peer,
            ip,
        })
    }

    fn post(state: &AppState, addr: SocketAddr, headers: HeaderMap) -> Result<Self, Deny> {
        Self::new(state, addr, headers, &Method::POST)
    }

    fn user(&self) -> Result<User, Deny> {
        let id = self
            .auth
            .session_user(&self.headers)
            .ok_or_else(|| fail(StatusCode::UNAUTHORIZED, "login required"))?;
        self.auth
            .read(|store| store.get(id).cloned())
            .ok_or_else(|| fail(StatusCode::UNAUTHORIZED, "login required"))
    }

    fn admin(&self) -> Result<User, Deny> {
        let user = self.user()?;
        if user.admin {
            Ok(user)
        } else {
            Err(fail(StatusCode::FORBIDDEN, "administrator only"))
        }
    }

    fn webauthn(&self) -> Result<Webauthn, Deny> {
        let origin = self
            .auth
            .origin(&self.headers, self.peer)
            .ok_or_else(|| fail(StatusCode::BAD_REQUEST, "unknown host"))?;
        let rp_id = origin
            .host_str()
            .ok_or_else(|| fail(StatusCode::BAD_REQUEST, "unknown host"))?;
        WebauthnBuilder::new(rp_id, &origin)
            .and_then(|builder| builder.rp_name("Sabia").build())
            .map_err(|e| {
                tracing::warn!("passkeys unavailable for this origin: {e}");
                fail(
                    StatusCode::BAD_REQUEST,
                    "passkeys need HTTPS on a real hostname",
                )
            })
    }

    fn keys(&self, username: &str) -> [String; 2] {
        [
            format!("ip:{}", self.ip),
            format!("user:{}", username.to_ascii_lowercase()),
        ]
    }

    fn guard(&self, keys: &[String; 2]) -> Result<(), Deny> {
        let refs = [keys[0].as_str(), keys[1].as_str()];
        if self.auth.locked(&refs) {
            Err(fail(
                StatusCode::TOO_MANY_REQUESTS,
                "too many attempts, try again later",
            ))
        } else {
            Ok(())
        }
    }

    fn failed(&self, keys: &[String; 2]) -> Deny {
        self.auth
            .record_failure(&[keys[0].as_str(), keys[1].as_str()]);
        invalid_credentials()
    }

    fn pending(&self, pending: Pending) -> Result<String, Deny> {
        self.auth
            .put_pending(pending)
            .ok_or_else(|| fail(StatusCode::TOO_MANY_REQUESTS, "too many pending logins"))
    }

    fn finish_login(&self, user: Uuid, keys: &[String; 2]) -> Response {
        self.auth.clear_failures(&[keys[1].as_str()]);
        self.auth
            .start_session(user, false, None, &self.headers, self.peer)
    }
}

fn check_totp(auth: &Auth, user: &User, secret: &str, code: &str) -> bool {
    let Some(totp) = totp_for(secret, &user.username) else {
        return false;
    };
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return false;
    };
    let step = now.as_secs() / 30;
    let mut last = lock(&auth.last_totp_step);
    let floor = last.get(&user.id).copied().unwrap_or(0);
    // One code works once: a step at or below the last accepted one is a replay.
    for candidate in [step.saturating_sub(1), step, step + 1] {
        if candidate > floor && constant_time_eq(&totp.generate(candidate * 30), code.trim()) {
            last.insert(user.id, candidate);
            return true;
        }
    }
    false
}

fn totp_for(secret: &str, account: &str) -> Option<TOTP> {
    let bytes = Secret::Encoded(secret.to_string()).to_bytes().ok()?;
    TOTP::new(
        Algorithm::SHA1,
        6,
        1,
        30,
        bytes,
        Some("Sabia".to_string()),
        account.to_string(),
    )
    .ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetupBody {
    setup_code: String,
    username: String,
    password: String,
}

async fn setup(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<SetupBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let keys = ctx.keys("");
    ctx.guard(&keys)?;

    let code_ok = lock(&ctx.auth.setup_code)
        .as_deref()
        .is_some_and(|code| constant_time_eq(code, body.setup_code.trim()));
    if !code_ok {
        return Err(ctx.failed(&keys));
    }
    let username = body.username.trim().to_string();
    if !valid_username(&username) || !valid_password(&body.password) {
        return Err(fail(
            StatusCode::BAD_REQUEST,
            "username must be 1-64 characters and the password at least 10",
        ));
    }

    let id = Uuid::new_v4();
    let user = User {
        id,
        username,
        password_hash: hash_async(body.password).await?,
        admin: true,
        totp_secret: None,
        passkeys: Vec::new(),
        active_profile: None,
    };
    let created = ctx
        .auth
        .write(|store| {
            let empty = store.users.is_empty();
            if empty {
                store.users.push(user);
            }
            empty
        })
        .map_err(server_error)?;
    if !created {
        return Err(fail(StatusCode::CONFLICT, "setup already completed"));
    }
    *lock(&ctx.auth.setup_code) = None;
    Ok(ctx.finish_login(id, &keys))
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn login(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<LoginBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let keys = ctx.keys(&body.username);
    ctx.guard(&keys)?;

    let user = ctx
        .auth
        .read(|store| store.by_name(&body.username).cloned());
    let hash = user
        .as_ref()
        .map_or_else(|| ctx.auth.dummy_hash.clone(), |u| u.password_hash.clone());
    let verified = verify_async(body.password, hash).await;
    let Some(user) = user.filter(|_| verified) else {
        return Err(ctx.failed(&keys));
    };

    if !user.has_mfa() {
        return Ok(ctx.finish_login(user.id, &keys));
    }
    let challenge = ctx.pending(Pending::Mfa(user.id))?;
    Ok(Json(json!({
        "status": "mfa",
        "challenge": challenge,
        "totp": user.totp_secret.is_some(),
        "passkey": !user.passkeys.is_empty(),
    }))
    .into_response())
}

#[derive(Deserialize)]
struct TotpBody {
    challenge: String,
    code: String,
}

async fn login_totp(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<TotpBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx
        .auth
        .mfa_user(&body.challenge)
        .and_then(|id| ctx.auth.read(|store| store.get(id).cloned()))
        .ok_or_else(invalid_credentials)?;
    let keys = ctx.keys(&user.username);
    ctx.guard(&keys)?;

    let valid = user
        .totp_secret
        .as_deref()
        .is_some_and(|secret| check_totp(&ctx.auth, &user, secret, &body.code));
    if !valid {
        return Err(ctx.failed(&keys));
    }
    ctx.auth.take_pending(&body.challenge);
    Ok(ctx.finish_login(user.id, &keys))
}

#[derive(Deserialize)]
struct PasskeyStartBody {
    /// Present when a password already succeeded; absent for passwordless sign-in.
    challenge: Option<String>,
    username: Option<String>,
}

async fn login_passkey_start(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<PasskeyStartBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = match (&body.challenge, &body.username) {
        (Some(challenge), _) => ctx
            .auth
            .mfa_user(challenge)
            .and_then(|id| ctx.auth.read(|store| store.get(id).cloned())),
        (None, Some(username)) => ctx.auth.read(|store| store.by_name(username).cloned()),
        (None, None) => None,
    };
    let keys = ctx.keys(body.username.as_deref().unwrap_or_default());
    ctx.guard(&keys)?;
    let Some(user) = user.filter(|u| !u.passkeys.is_empty()) else {
        return Err(ctx.failed(&keys));
    };

    let (options, state) = ctx
        .webauthn()?
        .start_passkey_authentication(&user.passkeys)
        .map_err(|e| server_error(format!("passkey authentication start: {e}")))?;
    let challenge = ctx.pending(Pending::PasskeyAuthentication(user.id, Box::new(state)))?;
    Ok(Json(json!({ "challenge": challenge, "options": options })).into_response())
}

#[derive(Deserialize)]
struct PasskeyFinishBody {
    challenge: String,
    credential: PublicKeyCredential,
}

async fn login_passkey_finish(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<PasskeyFinishBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let keys = ctx.keys("");
    ctx.guard(&keys)?;
    let Some(Pending::PasskeyAuthentication(user_id, passkey_state)) =
        ctx.auth.take_pending(&body.challenge)
    else {
        return Err(ctx.failed(&keys));
    };

    let Ok(result) = ctx
        .webauthn()?
        .finish_passkey_authentication(&body.credential, &passkey_state)
    else {
        return Err(ctx.failed(&keys));
    };
    ctx.auth
        .write(|store| {
            if let Some(user) = store.get_mut(user_id) {
                for passkey in &mut user.passkeys {
                    passkey.update_credential(&result);
                }
            }
        })
        .map_err(server_error)?;
    Ok(ctx
        .auth
        .start_session(user_id, false, None, &ctx.headers, ctx.peer))
}

async fn logout(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    ctx.auth.end_session(&ctx.headers);
    Ok(ok())
}

async fn me(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    let user = Ctx::new(&state, addr, headers, &Method::GET)?.user()?;
    Ok(Json(user_json(&user)).into_response())
}

fn user_json(user: &User) -> Value {
    json!({
        "id": user.id,
        "username": user.username,
        "admin": user.admin,
        "totp": user.totp_secret.is_some(),
        "passkeys": user.passkeys.len(),
    })
}

#[derive(Deserialize)]
struct PasswordBody {
    password: String,
}

/// Re-checks the password for operations that weaken or replace a login factor.
async fn confirm_password(user: &User, password: String) -> Result<(), Deny> {
    if verify_async(password, user.password_hash.clone()).await {
        Ok(())
    } else {
        Err(fail(StatusCode::FORBIDDEN, "password is incorrect"))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordBody {
    password: String,
    new_password: String,
}

async fn change_password(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<ChangePasswordBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    if !valid_password(&body.new_password) {
        return Err(fail(
            StatusCode::BAD_REQUEST,
            "password must be at least 10 characters",
        ));
    }
    confirm_password(&user, body.password).await?;
    let hash = hash_async(body.new_password).await?;
    ctx.auth
        .write(|store| {
            if let Some(user) = store.get_mut(user.id) {
                user.password_hash = hash;
            }
        })
        .map_err(server_error)?;
    ctx.auth.drop_sessions_of(user.id);
    Ok(ctx
        .auth
        .start_session(user.id, false, None, &ctx.headers, ctx.peer))
}

async fn totp_begin(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    let secret = Secret::generate_secret().to_encoded().to_string();
    let totp = totp_for(&secret, &user.username)
        .ok_or_else(|| server_error("totp secret rejected".to_string()))?;
    let uri = totp.get_url();
    let challenge = ctx.pending(Pending::TotpEnrollment(user.id, secret.clone()))?;
    Ok(Json(json!({ "challenge": challenge, "secret": secret, "uri": uri })).into_response())
}

async fn totp_confirm(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<TotpBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    let keys = ctx.keys(&user.username);
    ctx.guard(&keys)?;
    let Some(Pending::TotpEnrollment(owner, secret)) = ctx.auth.take_pending(&body.challenge)
    else {
        return Err(fail(StatusCode::BAD_REQUEST, "enrollment expired"));
    };
    if owner != user.id || !check_totp(&ctx.auth, &user, &secret, &body.code) {
        return Err(ctx.failed(&keys));
    }
    ctx.auth
        .write(|store| {
            if let Some(user) = store.get_mut(user.id) {
                user.totp_secret = Some(secret);
            }
        })
        .map_err(server_error)?;
    Ok(ok())
}

async fn totp_disable(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<PasswordBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    confirm_password(&user, body.password).await?;
    ctx.auth
        .write(|store| {
            if let Some(user) = store.get_mut(user.id) {
                user.totp_secret = None;
            }
        })
        .map_err(server_error)?;
    Ok(ok())
}

async fn passkey_register_start(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    let exclude = user.passkeys.iter().map(|p| p.cred_id().clone()).collect();
    let (options, state) = ctx
        .webauthn()?
        .start_passkey_registration(user.id, &user.username, &user.username, Some(exclude))
        .map_err(|e| server_error(format!("passkey registration start: {e}")))?;
    let challenge = ctx.pending(Pending::PasskeyRegistration(user.id, Box::new(state)))?;
    Ok(Json(json!({ "challenge": challenge, "options": options })).into_response())
}

#[derive(Deserialize)]
struct PasskeyRegisterBody {
    challenge: String,
    credential: RegisterPublicKeyCredential,
}

async fn passkey_register_finish(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<PasskeyRegisterBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    let Some(Pending::PasskeyRegistration(owner, registration)) =
        ctx.auth.take_pending(&body.challenge)
    else {
        return Err(fail(StatusCode::BAD_REQUEST, "registration expired"));
    };
    if owner != user.id {
        return Err(fail(StatusCode::BAD_REQUEST, "registration expired"));
    }
    let passkey = ctx
        .webauthn()?
        .finish_passkey_registration(&body.credential, &registration)
        .map_err(|_| fail(StatusCode::BAD_REQUEST, "passkey was not accepted"))?;
    ctx.auth
        .write(|store| {
            if let Some(user) = store.get_mut(user.id) {
                user.passkeys.push(passkey);
            }
        })
        .map_err(server_error)?;
    Ok(ok())
}

async fn passkey_clear(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<PasswordBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    let user = ctx.user()?;
    confirm_password(&user, body.password).await?;
    ctx.auth
        .write(|store| {
            if let Some(user) = store.get_mut(user.id) {
                user.passkeys.clear();
            }
        })
        .map_err(server_error)?;
    Ok(ok())
}

async fn list_users(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    let ctx = Ctx::new(&state, addr, headers, &Method::GET)?;
    ctx.admin()?;
    let users: Vec<Value> = ctx
        .auth
        .read(|store| store.users.iter().map(user_json).collect());
    Ok(Json(users).into_response())
}

#[derive(Deserialize)]
struct CreateUserBody {
    username: String,
    password: String,
    #[serde(default)]
    admin: bool,
}

async fn create_user(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<CreateUserBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    ctx.admin()?;
    let username = body.username.trim().to_string();
    if !valid_username(&username) || !valid_password(&body.password) {
        return Err(fail(
            StatusCode::BAD_REQUEST,
            "username must be 1-64 characters and the password at least 10",
        ));
    }
    let user = User {
        id: Uuid::new_v4(),
        username,
        password_hash: hash_async(body.password).await?,
        admin: body.admin,
        totp_secret: None,
        passkeys: Vec::new(),
        active_profile: None,
    };
    let json = user_json(&user);
    let added = ctx
        .auth
        .write(|store| {
            let free = store.by_name(&user.username).is_none();
            if free {
                store.users.push(user);
            }
            free
        })
        .map_err(server_error)?;
    if added {
        Ok(Json(json).into_response())
    } else {
        Err(fail(StatusCode::CONFLICT, "username is taken"))
    }
}

async fn delete_user(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Reply {
    let ctx = Ctx::new(&state, addr, headers, &Method::DELETE)?;
    let admin = ctx.admin()?;
    if admin.id == id {
        return Err(fail(StatusCode::BAD_REQUEST, "you cannot delete yourself"));
    }
    let removed = ctx
        .auth
        .write(|store| {
            let before = store.users.len();
            store.users.retain(|user| user.id != id);
            store.profile_owners.retain(|_, owner| *owner != id);
            store.users.len() != before
        })
        .map_err(server_error)?;
    if !removed {
        return Err(fail(StatusCode::NOT_FOUND, "no such user"));
    }
    ctx.auth.drop_sessions_of(id);
    Ok(ok())
}

async fn list_profiles(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
) -> Reply {
    let ctx = Ctx::new(&state, addr, headers, &Method::GET)?;
    ctx.admin()?;
    let profiles: Vec<Value> = ctx
        .auth
        .profile_owners()
        .into_iter()
        .map(|(name, owner)| json!({ "name": name, "owner": owner }))
        .collect();
    Ok(Json(profiles).into_response())
}

#[derive(Deserialize)]
struct AssignBody {
    profile: String,
    owner: Option<Uuid>,
}

async fn assign_profile(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<AssignBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    ctx.admin()?;
    let assigned = ctx
        .auth
        .assign_profile(&body.profile, body.owner)
        .map_err(server_error)?;
    if assigned {
        Ok(ok())
    } else {
        Err(fail(StatusCode::NOT_FOUND, "no such profile or user"))
    }
}

#[derive(Deserialize)]
struct PairBody {
    code: String,
}

/// Turns the code from the QR, or the invite typed by hand, into a limited
/// session for this phone.
async fn redeem_pairing(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(body): Json<PairBody>,
) -> Reply {
    let ctx = Ctx::post(&state, addr, headers)?;
    // Per client address only: a shared key would let anyone who reaches a public
    // server lock every phone out of pairing with a few wrong guesses.
    let keys = [format!("ip:{}", ctx.ip), format!("pair:{}", ctx.ip)];
    ctx.guard(&keys)?;
    let Some((user, tv)) = ctx.auth.redeem_pairing(&body.code) else {
        return Err(ctx.failed(&keys));
    };
    Ok(ctx
        .auth
        .start_session(user, true, tv, &ctx.headers, ctx.peer))
}
