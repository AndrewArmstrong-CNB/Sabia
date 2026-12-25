mod profiles;
mod routes;
mod store;

use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};

use axum::{
    extract::{ConnectInfo, Request, State},
    http::{header, HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::{rngs::OsRng, Rng, RngCore};
use serde_json::json;
use uuid::Uuid;
use webauthn_rs::prelude::{PasskeyAuthentication, PasskeyRegistration, Url};

pub(crate) use profiles::Actor;
pub(crate) use routes::{router, status};

/// The signed-in user, attached to requests that passed [`require_session`].
#[derive(Clone)]
pub(crate) struct SessionUser {
    pub(crate) user: Uuid,
    /// Session token of a paired phone, which holds its own profile choice.
    pub(crate) phone: Option<String>,
    /// Apple TV session a paired phone is bound to.
    pub(crate) tv: Option<String>,
}
use store::Store;

use crate::remote::REMOTE_COMMANDS;
use crate::state::AppState;

const COOKIE: &str = "sabia_session";
const SESSION_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const REMOTE_SESSION_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const PAIRING_TTL: Duration = Duration::from_secs(30 * 60);
const PAIRING_REUSE_MIN: Duration = Duration::from_secs(15 * 60);
const PENDING_TTL: Duration = Duration::from_secs(5 * 60);
const PENDING_CAP: usize = 1000;
const LOCKOUT_FAILURES: u32 = 5;
const LOCKOUT_WINDOW: Duration = Duration::from_secs(15 * 60);

/// Operator settings for browser authentication. Auth is off unless the
/// operator opts in, so existing unauthenticated installs keep working.
pub struct AuthConfig {
    /// Externally visible base URL (`https://karaoke.example.com`). Pins the
    /// WebAuthn relying party and the `Secure` cookie flag.
    pub public_url: Option<String>,
    /// Reverse proxies (IPs or CIDRs) whose `X-Forwarded-*` headers are believed.
    pub trusted_proxies: Vec<String>,
    pub data_dir: PathBuf,
}

#[derive(Clone, Copy)]
struct Cidr {
    net: IpAddr,
    prefix: u8,
}

impl Cidr {
    fn parse(text: &str) -> Result<Self, String> {
        let (addr, prefix) = text.split_once('/').unwrap_or((text, ""));
        let net: IpAddr = addr
            .trim()
            .parse()
            .map_err(|_| format!("invalid trusted proxy `{text}`"))?;
        let max = if net.is_ipv4() { 32 } else { 128 };
        let prefix = if prefix.is_empty() {
            max
        } else {
            prefix
                .trim()
                .parse::<u8>()
                .ok()
                .filter(|p| *p <= max)
                .ok_or_else(|| format!("invalid prefix in trusted proxy `{text}`"))?
        };
        Ok(Self { net, prefix })
    }

    fn contains(self, ip: IpAddr) -> bool {
        match (self.net, ip.to_canonical()) {
            (IpAddr::V4(net), IpAddr::V4(ip)) => {
                let mask = u32::MAX
                    .checked_shl(32 - u32::from(self.prefix))
                    .unwrap_or(0);
                (u32::from(net) ^ u32::from(ip)) & mask == 0
            }
            (IpAddr::V6(net), IpAddr::V6(ip)) => {
                let mask = u128::MAX
                    .checked_shl(128 - u32::from(self.prefix))
                    .unwrap_or(0);
                (u128::from(net) ^ u128::from(ip)) & mask == 0
            }
            _ => false,
        }
    }
}

enum Pending {
    /// Password accepted; waiting for a second factor.
    Mfa(Uuid),
    PasskeyRegistration(Uuid, Box<PasskeyRegistration>),
    PasskeyAuthentication(Uuid, Box<PasskeyAuthentication>),
    TotpEnrollment(Uuid, String),
}

/// Who a pairing code signs in, the Apple TV session it joins, and when it expires.
type Pairing = (Uuid, Option<String>, Instant);

struct Session {
    user: Uuid,
    expires: Instant,
    /// A phone paired from a QR code: limited to the queue-remote surface.
    remote: bool,
    /// Profile this phone chose from its owner's profiles.
    profile: Option<String>,
    /// Apple TV session whose code paired this phone.
    tv: Option<String>,
}

pub(crate) struct Auth {
    store: Mutex<Store>,
    sessions: Mutex<HashMap<String, Session>>,
    pairings: Mutex<HashMap<String, Pairing>>,
    pending: Mutex<HashMap<String, (Pending, Instant)>>,
    failures: Mutex<HashMap<String, (u32, Instant)>>,
    last_totp_step: Mutex<HashMap<Uuid, u64>>,
    setup_code: Mutex<Option<String>>,
    public_url: Option<Url>,
    trusted: Vec<Cidr>,
    /// Hash verified for unknown usernames so a miss costs as much as a hit.
    dummy_hash: String,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn random_token() -> String {
    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

/// Letters and digits without the look-alikes (0/O, 1/I/L), so a code read off a TV is typed correctly.
const INVITE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const INVITE_LENGTH: usize = 6;

/// Pairing codes are six characters so a phone can type them when it cannot scan
/// the QR: about 30 bits. Online guessing is capped by the pairing lockout and the
/// code's short lifetime, not by the length alone.
fn invite_word() -> String {
    (0..INVITE_LENGTH)
        .map(|_| char::from(INVITE_ALPHABET[OsRng.gen_range(0..INVITE_ALPHABET.len())]))
        .collect()
}

/// Case, spaces, and hyphens do not matter when a person types the invite.
fn normalize_invite(input: &str) -> String {
    input
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

/// The code is already short enough to read as one piece.
pub(crate) fn display_invite(code: &str) -> String {
    code.to_string()
}

fn constant_time_eq(left: &str, right: &str) -> bool {
    let (left, right) = (left.as_bytes(), right.as_bytes());
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0_u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

impl Auth {
    pub(crate) fn new(config: AuthConfig) -> Result<Self, String> {
        let store = Store::load(config.data_dir.join("auth.json"))?;
        let public_url = config
            .public_url
            .as_deref()
            .map(str::trim)
            .filter(|url| !url.is_empty())
            .map(|url| Url::parse(url).map_err(|e| format!("invalid SABIA_PUBLIC_URL: {e}")))
            .transpose()?;
        let trusted = config
            .trusted_proxies
            .iter()
            .map(|entry| entry.trim())
            .filter(|entry| !entry.is_empty())
            .map(Cidr::parse)
            .collect::<Result<Vec<_>, _>>()?;

        let setup_code = store.users.is_empty().then(|| {
            let mut bytes = [0_u8; 6];
            OsRng.fill_bytes(&mut bytes);
            URL_SAFE_NO_PAD.encode(bytes)
        });

        Ok(Self {
            dummy_hash: routes::hash_password(&random_token())?,
            store: Mutex::new(store),
            sessions: Mutex::default(),
            pairings: Mutex::default(),
            pending: Mutex::default(),
            failures: Mutex::default(),
            last_totp_step: Mutex::default(),
            setup_code: Mutex::new(setup_code),
            public_url,
            trusted,
        })
    }

    /// Printed once at startup while no account exists, so only someone with
    /// access to the server logs can claim the first admin account.
    pub(crate) fn setup_code(&self) -> Option<String> {
        lock(&self.setup_code).clone()
    }

    /// Whether the account is an administrator.
    pub(crate) fn is_admin(&self, user: Uuid) -> bool {
        self.read(|store| store.get(user).is_some_and(|user| user.admin))
    }

    pub(crate) fn username_of(&self, user: Uuid) -> Option<String> {
        self.read(|store| store.get(user).map(|user| user.username.clone()))
    }

    fn read<R>(&self, f: impl FnOnce(&Store) -> R) -> R {
        f(&lock(&self.store))
    }

    fn write<R>(&self, f: impl FnOnce(&mut Store) -> R) -> Result<R, String> {
        let mut store = lock(&self.store);
        let out = f(&mut store);
        store
            .save()
            .map_err(|e| format!("cannot save accounts: {e}"))?;
        Ok(out)
    }

    fn trusted_peer(&self, peer: IpAddr) -> bool {
        self.trusted.iter().any(|cidr| cidr.contains(peer))
    }

    /// Real client address: the socket peer, or, behind a trusted proxy, the
    /// right-most `X-Forwarded-For` hop that is not itself a trusted proxy.
    fn client_ip(&self, headers: &HeaderMap, peer: IpAddr) -> IpAddr {
        if !self.trusted_peer(peer) {
            return peer;
        }
        header_str(headers, "x-forwarded-for")
            .and_then(|list| {
                list.rsplit(',')
                    .filter_map(|hop| hop.trim().parse::<IpAddr>().ok())
                    .find(|ip| !self.trusted_peer(*ip))
            })
            .unwrap_or(peer)
    }

    /// Origin the browser sees: the pinned public URL, or scheme and host
    /// rebuilt from the request, believing forwarded headers only from trusted proxies.
    fn origin(&self, headers: &HeaderMap, peer: IpAddr) -> Option<Url> {
        if let Some(url) = &self.public_url {
            return Some(url.clone());
        }
        let trusted = self.trusted_peer(peer);
        let forwarded = |name| header_str(headers, name).filter(|_| trusted);
        let scheme = match forwarded("x-forwarded-proto") {
            Some("https") => "https",
            _ => "http",
        };
        let host = forwarded("x-forwarded-host").or_else(|| header_str(headers, "host"))?;
        Url::parse(&format!("{scheme}://{host}")).ok()
    }

    fn secure(&self, headers: &HeaderMap, peer: IpAddr) -> bool {
        self.origin(headers, peer)
            .is_some_and(|url| url.scheme() == "https")
    }

    /// Blocks cross-site requests and cross-site WebSocket hijacking: a browser
    /// `Origin` that does not match the host the request was addressed to is refused.
    fn origin_allowed(&self, headers: &HeaderMap, method: &Method, peer: IpAddr) -> bool {
        let upgrade = headers.contains_key(header::UPGRADE);
        let safe = matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS) && !upgrade;
        let Some(origin) = header_str(headers, "origin") else {
            return safe;
        };
        let (Ok(origin), Some(expected)) = (Url::parse(origin), self.origin(headers, peer)) else {
            return false;
        };
        origin.host_str() == expected.host_str() && origin.port() == expected.port()
    }

    /// The user behind a valid session and whether it is a limited phone one.
    fn session_of(&self, headers: &HeaderMap) -> Option<(Uuid, bool)> {
        let token = cookie(headers, COOKIE)?;
        let mut sessions = lock(&self.sessions);
        let session = sessions.get_mut(token)?;
        let ttl = if session.remote {
            REMOTE_SESSION_TTL
        } else {
            SESSION_TTL
        };
        if session.expires <= Instant::now() {
            sessions.remove(token);
            return None;
        }
        let (user, remote) = (session.user, session.remote);
        session.expires = Instant::now() + ttl;
        drop(sessions);
        self.read(|store| store.get(user).map(|u| (u.id, remote)))
    }

    /// Apple TV session a paired phone is bound to.
    fn session_tv(&self, headers: &HeaderMap) -> Option<String> {
        let token = cookie(headers, COOKIE)?;
        lock(&self.sessions).get(token)?.tv.clone()
    }

    /// Only full sessions: account management never works from a paired phone.
    fn session_user(&self, headers: &HeaderMap) -> Option<Uuid> {
        self.session_of(headers)
            .and_then(|(user, remote)| (!remote).then_some(user))
    }

    /// Code embedded in the phone QR and typeable as an invite. Several phones may scan the same one, so
    /// it is reusable until it expires, and a fresh one replaces it as it ages. Each Apple TV gets its own.
    pub(crate) fn pairing_code(&self, user: Uuid, tv: Option<&str>) -> String {
        let now = Instant::now();
        let mut pairings = lock(&self.pairings);
        pairings.retain(|_, (_, _, expires)| *expires > now);
        if let Some((code, _)) = pairings.iter().find(|(_, (owner, scope, expires))| {
            *owner == user && scope.as_deref() == tv && *expires > now + PAIRING_REUSE_MIN
        }) {
            return code.clone();
        }
        let code = invite_word();
        pairings.insert(
            code.clone(),
            (user, tv.map(str::to_string), now + PAIRING_TTL),
        );
        code
    }

    fn redeem_pairing(&self, code: &str) -> Option<(Uuid, Option<String>)> {
        let (user, tv, expires) = lock(&self.pairings).get(&normalize_invite(code))?.clone();
        (expires > Instant::now())
            .then_some((user, tv))
            .filter(|(user, _)| self.read(|store| store.get(*user).is_some()))
    }

    pub(crate) fn public_base(&self) -> Option<String> {
        self.public_url
            .as_ref()
            .map(|url| url.as_str().trim_end_matches('/').to_string())
    }

    fn start_session(
        &self,
        user: Uuid,
        remote: bool,
        tv: Option<String>,
        headers: &HeaderMap,
        peer: IpAddr,
    ) -> Response {
        let ttl = if remote {
            REMOTE_SESSION_TTL
        } else {
            SESSION_TTL
        };
        let token = random_token();
        let now = Instant::now();
        {
            let mut sessions = lock(&self.sessions);
            sessions.retain(|_, session| session.expires > now);
            sessions.insert(
                token.clone(),
                Session {
                    user,
                    expires: now + ttl,
                    remote,
                    profile: None,
                    tv,
                },
            );
        }
        let secure = if self.secure(headers, peer) {
            "; Secure"
        } else {
            ""
        };
        let cookie = format!(
            "{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{secure}",
            ttl.as_secs()
        );
        (
            [(header::SET_COOKIE, cookie)],
            Json(json!({ "status": "ok" })),
        )
            .into_response()
    }

    fn end_session(&self, headers: &HeaderMap) {
        if let Some(token) = cookie(headers, COOKIE) {
            lock(&self.sessions).remove(token);
        }
    }

    fn drop_sessions_of(&self, user: Uuid) {
        lock(&self.sessions).retain(|_, session| session.user != user);
    }

    fn put_pending(&self, pending: Pending) -> Option<String> {
        let now = Instant::now();
        let mut map = lock(&self.pending);
        map.retain(|_, (_, expires)| *expires > now);
        if map.len() >= PENDING_CAP {
            return None;
        }
        let id = random_token();
        map.insert(id.clone(), (pending, now + PENDING_TTL));
        Some(id)
    }

    fn take_pending(&self, id: &str) -> Option<Pending> {
        let (pending, expires) = lock(&self.pending).remove(id)?;
        (expires > Instant::now()).then_some(pending)
    }

    fn mfa_user(&self, id: &str) -> Option<Uuid> {
        match lock(&self.pending).get(id) {
            Some((Pending::Mfa(user), expires)) if *expires > Instant::now() => Some(*user),
            _ => None,
        }
    }

    fn locked(&self, keys: &[&str]) -> bool {
        let failures = lock(&self.failures);
        keys.iter().any(|key| {
            failures.get(*key).is_some_and(|(count, last)| {
                *count >= LOCKOUT_FAILURES && last.elapsed() < LOCKOUT_WINDOW
            })
        })
    }

    fn record_failure(&self, keys: &[&str]) {
        let mut failures = lock(&self.failures);
        failures.retain(|_, (_, last)| last.elapsed() < LOCKOUT_WINDOW);
        for key in keys {
            let entry = failures
                .entry((*key).to_string())
                .or_insert((0, Instant::now()));
            entry.0 += 1;
            entry.1 = Instant::now();
        }
    }

    fn clear_failures(&self, keys: &[&str]) {
        let mut failures = lock(&self.failures);
        for key in keys {
            failures.remove(*key);
        }
    }
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    header_str(headers, "cookie")?
        .split(';')
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value)
}

fn peer_ip(request: &Request) -> IpAddr {
    request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map_or(IpAddr::from([0, 0, 0, 0]), |info| info.0.ip())
}

/// Gate for every command, media, and WebSocket route. A no-op when
/// authentication is not enabled.
pub(crate) async fn require_session(
    State(state): State<AppState>,
    mut request: Request,
    next: Next,
) -> Response {
    let Some(auth) = state.auth() else {
        return next.run(request).await;
    };
    let peer = peer_ip(&request);

    if !auth.origin_allowed(request.headers(), request.method(), peer) {
        return (StatusCode::FORBIDDEN, "cross-origin request refused").into_response();
    }
    let Some((user, remote)) = auth.session_of(request.headers()) else {
        return (StatusCode::UNAUTHORIZED, "login required").into_response();
    };
    if remote && !remote_allowed(request.uri().path()) {
        return (StatusCode::FORBIDDEN, "not available to paired phones").into_response();
    }
    let phone = remote
        .then(|| cookie(request.headers(), COOKIE).map(str::to_string))
        .flatten();
    let tv = remote.then(|| auth.session_tv(request.headers())).flatten();
    request
        .extensions_mut()
        .insert(SessionUser { user, phone, tv });
    next.run(request).await
}

/// Profile commands a paired phone adds to the queue surface, so each phone
/// can pick or create its own profile.
const PHONE_PROFILE_COMMANDS: &[&str] = &["switch_profile", "create_profile"];

/// What a QR-paired phone may reach: the queue commands, album art, and the
/// live socket.
fn remote_allowed(path: &str) -> bool {
    match path.strip_prefix("/api/cmd/") {
        Some(name) => REMOTE_COMMANDS.contains(&name) || PHONE_PROFILE_COMMANDS.contains(&name),
        None => matches!(path, "/ws" | "/api/asset" | "/api/requests"),
    }
}

/// Applies sign-in rules to a command: profile commands answer for the signed-in
/// user, and queued songs are stamped with who added them. `Err` is a finished
/// response; `Ok` is the payload to dispatch normally.
pub(crate) fn scope_command(
    state: &AppState,
    session: Option<axum::Extension<SessionUser>>,
    name: &str,
    payload: serde_json::Value,
) -> Result<serde_json::Value, Box<Response>> {
    let (Some(auth), Some(axum::Extension(session))) = (state.auth(), session) else {
        return Ok(payload);
    };
    let actor = Actor {
        user: session.user,
        phone: session.phone.as_deref(),
    };

    if let Some(outcome) = auth.profile_command(actor, name, &payload) {
        return Err(Box::new(match outcome {
            Ok(value) => Json(value).into_response(),
            Err((status, message)) => (status, message).into_response(),
        }));
    }
    if matches!(name, "add_playback_queue_entry" | "add_playlist_to_queue") {
        let stamped = auth.stamp_queue_entry(actor, payload);
        if actor.phone.is_some()
            && matches!(stamped.get("addedBy"), None | Some(serde_json::Value::Null))
        {
            return Err(Box::new(
                (StatusCode::CONFLICT, "choose a profile first").into_response(),
            ));
        }
        return Ok(stamped);
    }
    Ok(payload)
}
