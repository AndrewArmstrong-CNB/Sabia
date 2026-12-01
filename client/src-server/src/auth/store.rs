use std::{collections::HashMap, fs, io, io::Write, path::PathBuf};

use serde::{Deserialize, Serialize};
use uuid::Uuid;
use webauthn_rs::prelude::Passkey;

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct User {
    pub(crate) id: Uuid,
    pub(crate) username: String,
    pub(crate) password_hash: String,
    pub(crate) admin: bool,
    #[serde(default)]
    pub(crate) totp_secret: Option<String>,
    #[serde(default)]
    pub(crate) passkeys: Vec<Passkey>,
    /// Karaoke profile this user last switched to.
    #[serde(default)]
    pub(crate) active_profile: Option<String>,
}

impl User {
    pub(crate) fn has_mfa(&self) -> bool {
        self.totp_secret.is_some() || !self.passkeys.is_empty()
    }
}

/// Accounts persisted in `auth.json` inside the data folder, written with
/// owner-only permissions.
// ponytail: TOTP secrets are stored in plaintext in this 0600 file; encrypt with an operator key if that matters.
#[derive(Default, Serialize, Deserialize)]
pub(crate) struct Store {
    pub(crate) users: Vec<User>,
    /// Karaoke profile name to the user who owns it. Profiles absent from
    /// this map are unassigned.
    #[serde(default)]
    pub(crate) profile_owners: HashMap<String, Uuid>,
    #[serde(skip)]
    path: PathBuf,
}

impl Store {
    pub(crate) fn load(path: PathBuf) -> Result<Self, String> {
        let mut store = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<Self>(&bytes)
                .map_err(|e| format!("{} is corrupt: {e}", path.display()))?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => Self::default(),
            Err(e) => return Err(format!("cannot read {}: {e}", path.display())),
        };
        store.path = path;
        Ok(store)
    }

    pub(crate) fn save(&self) -> io::Result<()> {
        let tmp = self.path.with_extension("json.tmp");
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);

        let mut file = options.open(&tmp)?;
        file.write_all(&serde_json::to_vec_pretty(self).map_err(io::Error::other)?)?;
        file.sync_all()?;
        fs::rename(tmp, &self.path)
    }

    pub(crate) fn by_name(&self, username: &str) -> Option<&User> {
        self.users
            .iter()
            .find(|user| user.username.eq_ignore_ascii_case(username))
    }

    pub(crate) fn get(&self, id: Uuid) -> Option<&User> {
        self.users.iter().find(|user| user.id == id)
    }

    pub(crate) fn get_mut(&mut self, id: Uuid) -> Option<&mut User> {
        self.users.iter_mut().find(|user| user.id == id)
    }
}
