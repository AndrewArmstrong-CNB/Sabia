use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
    time::{Duration, Instant},
};

use app_api::CommandState;
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Extension, Json,
};
use serde::{Deserialize, Serialize};

use crate::auth::SessionUser;
use crate::events::ScopedRuntime;
use crate::state::AppState;

/// Header a client sends to act on one Apple TV session instead of the default one.
pub(crate) const TV_HEADER: &str = "x-sabia-tv";

/// A TV that has not checked in for this long is shown as offline and left out of the list.
const ONLINE_FOR: Duration = Duration::from_secs(30);
/// A session whose last window closed keeps its queue for this long, so a reload does not empty it.
const KEEP_FOR: Duration = Duration::from_secs(5 * 60);
const MAX_TVS: usize = 16;
const MAX_NAME: usize = 40;
const MAX_PLAYING: usize = 120;

struct TvEntry {
    name: String,
    seen: Instant,
    /// Open display windows. While there is one the session stays up, however quiet its heartbeat.
    windows: usize,
    now_playing: Option<String>,
    commands: CommandState,
}

impl TvEntry {
    fn is_online(&self) -> bool {
        self.windows > 0 || self.seen.elapsed() < ONLINE_FOR
    }
}

#[derive(Default)]
pub(crate) struct TvRegistry {
    entries: Mutex<HashMap<String, TvEntry>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TvInfo {
    id: String,
    name: String,
    now_playing: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Heartbeat {
    id: String,
    name: String,
    now_playing: Option<String>,
}

fn valid_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn clean(text: &str, max: usize) -> String {
    text.chars()
        .filter(|c| !c.is_control())
        .take(max)
        .collect::<String>()
        .trim()
        .to_string()
}

/// The TV session a request acts on. A paired phone is bound to the TV whose
/// code it scanned and cannot pick another; everyone else chooses with the header.
pub(crate) fn requested_scope(
    session: Option<&SessionUser>,
    headers: &HeaderMap,
) -> Option<String> {
    if let Some(session) = session.filter(|session| session.phone.is_some()) {
        return session.tv.clone();
    }
    headers
        .get(TV_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .filter(|id| !id.is_empty())
}

impl AppState {
    /// Command state of the requested TV session, or the default one when there is none.
    pub(crate) fn commands_for(&self, tv: Option<&str>) -> Result<CommandState, &'static str> {
        let Some(id) = tv else {
            return Ok(self.commands.clone());
        };
        lock(&self.tvs.entries)
            .get(id)
            .map(|entry| entry.commands.clone())
            .ok_or("unknown tv session")
    }

    /// A display window of the session connected: the session stays open until the last one leaves.
    pub(crate) fn tv_window_opened(&self, id: &str) {
        self.tv_windows(id, |entry| entry.windows += 1);
    }

    pub(crate) fn tv_window_closed(&self, id: &str) {
        self.tv_windows(id, |entry| {
            entry.windows = entry.windows.saturating_sub(1);
            // With no window left the session is offline at once; its queue waits for a return.
            entry.seen = Instant::now() - ONLINE_FOR;
        });
    }

    fn tv_windows(&self, id: &str, update: impl FnOnce(&mut TvEntry)) {
        let changed = {
            let mut entries = lock(&self.tvs.entries);
            let Some(entry) = entries.get_mut(id) else {
                return;
            };
            let was_online = entry.is_online();
            update(entry);
            was_online != entry.is_online()
        };
        if changed {
            self.events.emit("tvs-changed", &self.tv_list());
        }
    }

    pub(crate) fn tv_exists(&self, id: &str) -> bool {
        lock(&self.tvs.entries).contains_key(id)
    }

    pub(crate) fn tv_list(&self) -> Vec<TvInfo> {
        let mut list: Vec<TvInfo> = lock(&self.tvs.entries)
            .iter()
            .filter(|(_, entry)| entry.is_online())
            .map(|(id, entry)| TvInfo {
                id: id.clone(),
                name: entry.name.clone(),
                now_playing: entry.now_playing.clone(),
            })
            .collect();
        list.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
        list
    }

    fn register_tv(&self, beat: Heartbeat) -> Result<(), &'static str> {
        if !valid_id(&beat.id) {
            return Err("invalid tv id");
        }
        let name = clean(&beat.name, MAX_NAME);
        if name.is_empty() {
            return Err("tv name is required");
        }
        let now_playing = beat
            .now_playing
            .map(|text| clean(&text, MAX_PLAYING))
            .filter(|text| !text.is_empty());

        let changed = {
            let mut entries = lock(&self.tvs.entries);
            entries.retain(|_, entry| entry.windows > 0 || entry.seen.elapsed() < KEEP_FOR);
            if !entries.contains_key(&beat.id) && entries.len() >= MAX_TVS {
                return Err("too many tv sessions");
            }
            let entry = entries.entry(beat.id.clone()).or_insert_with(|| TvEntry {
                name: String::new(),
                seen: Instant::now() - ONLINE_FOR,
                windows: 0,
                now_playing: None,
                commands: CommandState::new(Arc::new(ScopedRuntime::new(
                    (*self.events).clone(),
                    beat.id.clone(),
                ))),
            });
            let changed =
                entry.name != name || entry.now_playing != now_playing || !entry.is_online();
            entry.name = name;
            entry.now_playing = now_playing;
            entry.seen = Instant::now();
            changed
        };
        if changed {
            self.events.emit("tvs-changed", &self.tv_list());
        }
        Ok(())
    }
}

pub(crate) async fn handle_list(State(state): State<AppState>) -> Json<Vec<TvInfo>> {
    Json(state.tv_list())
}

pub(crate) async fn handle_heartbeat(
    State(state): State<AppState>,
    session: Option<Extension<SessionUser>>,
    Json(beat): Json<Heartbeat>,
) -> Response {
    // Only a full sign-in registers a TV; paired phones never reach this route.
    let _ = session;
    match state.register_tv(beat) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(message) => (StatusCode::BAD_REQUEST, message).into_response(),
    }
}
