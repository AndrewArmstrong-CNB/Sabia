use app_core::ProfileStore;
use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use super::{lock, Auth};

pub(crate) type Outcome = Result<Value, (StatusCode, &'static str)>;

#[derive(Deserialize)]
struct NameArgs {
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScoreArgs {
    song_hash: String,
    score: u32,
    profile: Option<String>,
}

/// Who is asking: a signed-in user, plus the session token when it is a
/// paired phone, which keeps its own choice of profile.
#[derive(Clone, Copy)]
pub(crate) struct Actor<'a> {
    pub(crate) user: Uuid,
    pub(crate) phone: Option<&'a str>,
}

const NOT_YOURS: (StatusCode, &str) = (
    StatusCode::FORBIDDEN,
    "that profile belongs to another user",
);
const BAD_REQUEST: (StatusCode, &str) = (StatusCode::BAD_REQUEST, "invalid request");
const SAVE_FAILED: (StatusCode, &str) = (StatusCode::INTERNAL_SERVER_ERROR, "internal error");

impl Auth {
    fn owns(&self, user: Uuid, profile: &str) -> bool {
        self.read(|store| store.profile_owners.get(profile) == Some(&user))
    }

    fn owned_by(&self, user: Uuid, store: &ProfileStore) -> Vec<String> {
        self.read(|accounts| {
            store
                .profiles
                .iter()
                .filter(|name| accounts.profile_owners.get(*name) == Some(&user))
                .cloned()
                .collect()
        })
    }

    fn chosen_profile(&self, actor: Actor<'_>) -> Option<String> {
        // A paired phone speaks for itself: the owner's own profile is never lent to it.
        if let Some(token) = actor.phone {
            return lock(&self.sessions)
                .get(token)
                .and_then(|s| s.profile.clone());
        }
        self.read(|store| store.get(actor.user).and_then(|u| u.active_profile.clone()))
    }

    fn active_profile(&self, actor: Actor<'_>, owned: &[String]) -> Option<String> {
        let chosen = self
            .chosen_profile(actor)
            .filter(|name| owned.contains(name));
        // A paired phone has to say who it is; only the host falls back to a default.
        if actor.phone.is_some() {
            chosen
        } else {
            chosen.or_else(|| owned.first().cloned())
        }
    }

    fn set_active(
        &self,
        actor: Actor<'_>,
        profile: Option<String>,
    ) -> Result<(), (StatusCode, &'static str)> {
        if let Some(token) = actor.phone {
            if let Some(session) = lock(&self.sessions).get_mut(token) {
                session.profile = profile;
            }
            return Ok(());
        }
        self.write(|store| {
            if let Some(account) = store.get_mut(actor.user) {
                account.active_profile = profile;
            }
        })
        .map_err(|_| SAVE_FAILED)
    }

    /// Profiles a signed-in user may see, with that user's own active profile.
    /// Scores stay shared so every leaderboard keeps working. Unowned profiles
    /// stay hidden until an administrator assigns them.
    fn load_profiles(&self, actor: Actor<'_>) -> Outcome {
        let mut store = ProfileStore::load();
        store.profiles = self.owned_by(actor.user, &store);
        store.active = self.active_profile(actor, &store.profiles);
        serde_json::to_value(store).map_err(|_| SAVE_FAILED)
    }

    fn create_profile(&self, actor: Actor<'_>, name: String) -> Outcome {
        let name = name.trim().to_string();
        if name.is_empty() {
            return Err(BAD_REQUEST);
        }
        let mut store = ProfileStore::load();
        let taken = store.profiles.contains(&name);
        let user = actor.user;
        let owner = self.read(|accounts| accounts.profile_owners.get(&name).copied());
        if taken && owner != Some(user) {
            return Err((StatusCode::CONFLICT, "profile name is taken"));
        }
        if !taken {
            store.create_profile(name.clone());
        }
        self.write(|accounts| {
            accounts.profile_owners.insert(name.clone(), user);
        })
        .map_err(|_| SAVE_FAILED)?;
        self.set_active(actor, Some(name))?;
        Ok(Value::Null)
    }

    fn delete_profile(&self, user: Uuid, name: &str) -> Outcome {
        if !self.owns(user, name) {
            return Err(NOT_YOURS);
        }
        ProfileStore::load().delete_profile(name);
        self.write(|accounts| {
            accounts.profile_owners.remove(name);
            for account in &mut accounts.users {
                if account.active_profile.as_deref() == Some(name) {
                    account.active_profile = None;
                }
            }
        })
        .map_err(|_| SAVE_FAILED)?;
        Ok(Value::Null)
    }

    fn add_score(&self, actor: Actor<'_>, args: ScoreArgs) -> Outcome {
        let store = ProfileStore::load();
        let owned = self.owned_by(actor.user, &store);
        let profile = match args.profile {
            Some(profile) => profile,
            None => self.active_profile(actor, &owned).ok_or(BAD_REQUEST)?,
        };
        if !owned.contains(&profile) {
            return Err(NOT_YOURS);
        }
        let mut store = store;
        store.add_score(&args.song_hash, args.score, Some(&profile));
        Ok(Value::Null)
    }

    /// Profile commands for a signed-in user, answered against that user's own
    /// profiles instead of the shared active one. `None` means the command is
    /// not about profiles and runs as usual.
    pub(crate) fn profile_command(
        &self,
        actor: Actor<'_>,
        name: &str,
        payload: &Value,
    ) -> Option<Outcome> {
        let user = actor.user;
        let parse = |value: &Value| {
            serde_json::from_value::<NameArgs>(value.clone()).map_err(|_| BAD_REQUEST)
        };
        Some(match name {
            "load_profiles" => self.load_profiles(actor),
            "create_profile" => {
                parse(payload).and_then(|args| self.create_profile(actor, args.name))
            }
            "switch_profile" => parse(payload).and_then(|args| {
                if !self.owns(user, &args.name) {
                    return Err(NOT_YOURS);
                }
                self.set_active(actor, Some(args.name))
                    .map(|()| Value::Null)
            }),
            "delete_profile" => {
                parse(payload).and_then(|args| self.delete_profile(user, &args.name))
            }
            "add_score" => serde_json::from_value::<ScoreArgs>(payload.clone())
                .map_err(|_| BAD_REQUEST)
                .and_then(|args| self.add_score(actor, args)),
            _ => return None,
        })
    }

    /// Stamps a queued song with the profile of whoever queued it. The client
    /// may suggest one, but only a profile the user owns is believed; otherwise
    /// it is the actor's active profile.
    pub(crate) fn stamp_queue_entry(&self, actor: Actor<'_>, payload: Value) -> Value {
        let Value::Object(mut fields) = payload else {
            return payload;
        };
        // A host screen such as an Apple TV may queue a song for nobody in particular by
        // sending `addedBy: null`. Phones cannot: each one has to say who it is.
        if actor.phone.is_none() && matches!(fields.get("addedBy"), Some(Value::Null)) {
            return Value::Object(fields);
        }
        let store = ProfileStore::load();
        let owned = self.owned_by(actor.user, &store);
        let suggested = fields
            .get("addedBy")
            .and_then(Value::as_str)
            .filter(|name| owned.iter().any(|owned| owned == name))
            .map(str::to_string);
        let added_by = suggested.or_else(|| self.active_profile(actor, &owned));
        fields.insert(
            "addedBy".to_string(),
            added_by.map_or(Value::Null, Value::String),
        );
        Value::Object(fields)
    }

    /// Every profile with its owner, for the administrator's assignment list.
    pub(crate) fn profile_owners(&self) -> Vec<(String, Option<Uuid>)> {
        let store = ProfileStore::load();
        self.read(|accounts| {
            store
                .profiles
                .into_iter()
                .map(|name| {
                    let owner = accounts.profile_owners.get(&name).copied();
                    (name, owner)
                })
                .collect()
        })
    }

    pub(crate) fn assign_profile(
        &self,
        profile: &str,
        owner: Option<Uuid>,
    ) -> Result<bool, String> {
        if !ProfileStore::load()
            .profiles
            .iter()
            .any(|name| name == profile)
        {
            return Ok(false);
        }
        self.write(|accounts| {
            if owner.is_some_and(|id| accounts.get(id).is_none()) {
                return false;
            }
            match owner {
                Some(id) => accounts.profile_owners.insert(profile.to_string(), id),
                None => accounts.profile_owners.remove(profile),
            };
            for account in &mut accounts.users {
                if account.active_profile.as_deref() == Some(profile) && Some(account.id) != owner {
                    account.active_profile = None;
                }
            }
            true
        })
    }
}
