//! Playlist storage: playlists read from the media source (replaced on every scan) and the ones
//! people make in the app, which carry the `sabia:` id prefix and survive scans.

use std::collections::HashSet;

use diesel::prelude::*;

use crate::error::SabiaError;

use super::connection::with_conn_mut;
use super::schema::{playlist_songs, playlists, songs};
use super::sql_functions::json_extract_text;

/// Id prefix of playlists made in the app.
const MANAGED_PREFIX: &str = "sabia:";

#[derive(Debug, Clone)]
pub(crate) struct PlaylistDefinition {
    pub id: String,
    pub name: String,
    /// Local song paths or remote media item ids, depending on `key_kind`.
    pub song_keys: Vec<String>,
}

#[derive(Debug, Clone, Copy)]
pub(crate) enum PlaylistSongKeyKind<'a> {
    LocalPath,
    RemoteItemId { origin_kind: &'a str },
}

/// Atomically replace playlist navigation data for the active library source.
/// Entries not present in the scanned song catalogue are ignored.
pub(crate) fn replace_all_playlists(
    definitions: &[PlaylistDefinition],
    key_kind: PlaylistSongKeyKind<'_>,
) -> Result<(), SabiaError> {
    with_conn_mut(|conn| {
        conn.transaction::<_, SabiaError, _>(|conn| {
            // Playlists made in the app are not part of what a scan finds.
            diesel::delete(
                playlists::table.filter(playlists::id.not_like(format!("{MANAGED_PREFIX}%"))),
            )
            .execute(conn)?;

            for playlist in definitions {
                if playlist.id.is_empty() || playlist.name.trim().is_empty() {
                    continue;
                }
                diesel::insert_into(playlists::table)
                    .values((
                        playlists::id.eq(&playlist.id),
                        playlists::name.eq(playlist.name.trim()),
                    ))
                    .execute(conn)?;

                let mut seen_song_ids = HashSet::new();
                for (position, key) in playlist.song_keys.iter().enumerate() {
                    let song_id = match key_kind {
                        PlaylistSongKeyKind::LocalPath => songs::table
                            .filter(songs::path.eq(key))
                            .select(songs::id)
                            .first::<i64>(conn)
                            .optional()?,
                        PlaylistSongKeyKind::RemoteItemId { origin_kind } => songs::table
                            .filter(
                                json_extract_text(songs::payload, "$.origin.kind").eq(origin_kind),
                            )
                            .filter(json_extract_text(songs::payload, "$.origin.item_id").eq(key))
                            .select(songs::id)
                            .first::<i64>(conn)
                            .optional()?,
                    };
                    let Some(song_id) = song_id else {
                        continue;
                    };
                    if !seen_song_ids.insert(song_id) {
                        continue;
                    }
                    diesel::insert_into(playlist_songs::table)
                        .values((
                            playlist_songs::playlist_id.eq(&playlist.id),
                            playlist_songs::song_id.eq(song_id),
                            playlist_songs::position.eq(position as i64),
                        ))
                        .execute(conn)?;
                }
            }
            Ok(())
        })
    })
}

/// A playlist made in the app, with its songs in order.
#[derive(Debug, Clone)]
pub struct ManagedPlaylist {
    pub id: String,
    pub name: String,
    pub file_hashes: Vec<String>,
}

/// Every playlist made in the app, empty ones included.
pub fn list_managed_playlists() -> Result<Vec<ManagedPlaylist>, SabiaError> {
    with_conn_mut(|conn| {
        let rows: Vec<(String, String)> = playlists::table
            .filter(playlists::id.like(format!("{MANAGED_PREFIX}%")))
            .select((playlists::id, playlists::name))
            .load(conn)?;
        let mut out = Vec::with_capacity(rows.len());
        for (id, name) in rows {
            let file_hashes = playlist_songs::table
                .inner_join(songs::table.on(songs::id.eq(playlist_songs::song_id)))
                .filter(playlist_songs::playlist_id.eq(&id))
                .order(playlist_songs::position.asc())
                .select(songs::file_hash)
                .load::<String>(conn)?;
            out.push(ManagedPlaylist {
                id,
                name,
                file_hashes,
            });
        }
        out.sort_by_key(|playlist| playlist.name.to_lowercase());
        Ok(out)
    })
}

/// Creates or replaces a playlist made in the app. Hashes of songs that no longer exist are skipped.
pub fn save_managed_playlist(
    id: &str,
    name: &str,
    file_hashes: &[String],
) -> Result<(), SabiaError> {
    if !id.starts_with(MANAGED_PREFIX) {
        return Err(SabiaError::from("not a playlist made in the app"));
    }
    with_conn_mut(|conn| {
        conn.transaction::<_, SabiaError, _>(|conn| {
            diesel::replace_into(playlists::table)
                .values((playlists::id.eq(id), playlists::name.eq(name.trim())))
                .execute(conn)?;
            diesel::delete(playlist_songs::table.filter(playlist_songs::playlist_id.eq(id)))
                .execute(conn)?;
            let mut seen = HashSet::new();
            let mut position = 0_i64;
            for hash in file_hashes {
                let song_id = songs::table
                    .filter(songs::file_hash.eq(hash))
                    .select(songs::id)
                    .first::<i64>(conn)
                    .optional()?;
                let Some(song_id) = song_id else { continue };
                if !seen.insert(song_id) {
                    continue;
                }
                diesel::insert_into(playlist_songs::table)
                    .values((
                        playlist_songs::playlist_id.eq(id),
                        playlist_songs::song_id.eq(song_id),
                        playlist_songs::position.eq(position),
                    ))
                    .execute(conn)?;
                position += 1;
            }
            Ok(())
        })
    })
}

/// Removes a playlist made in the app; its songs stay in the library.
pub fn delete_managed_playlist(id: &str) -> Result<(), SabiaError> {
    if !id.starts_with(MANAGED_PREFIX) {
        return Err(SabiaError::from("not a playlist made in the app"));
    }
    with_conn_mut(|conn| {
        diesel::delete(playlists::table.filter(playlists::id.eq(id))).execute(conn)?;
        Ok(())
    })
}
