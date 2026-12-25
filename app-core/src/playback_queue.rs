use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};

use crate::playback_session::DuetSingers;
use crate::{LibraryMenuFilters, LoadSongsParams, Song, SongsStore};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackQueueEntry {
    pub id: String,
    pub song: Song,
    pub tempo: f64,
    pub key_offset: i32,
    /// Profile of the person who queued the song, shown when it starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub added_by: Option<String>,
    /// Who sings each part when the song is a duet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub singers: Option<DuetSingers>,
}

#[derive(Debug, Default)]
pub struct PlaybackQueue {
    entries: Mutex<VecDeque<PlaybackQueueEntry>>,
    next_id: AtomicU64,
}

impl PlaybackQueue {
    pub fn entries(&self) -> Result<Vec<PlaybackQueueEntry>, String> {
        self.entries
            .lock()
            .map(|entries| entries.iter().cloned().collect())
            .map_err(|_| "playback queue lock poisoned".to_string())
    }

    pub fn add(
        &self,
        file_hash: &str,
        tempo: f64,
        key_offset: i32,
        add_to_front: bool,
        added_by: Option<String>,
        singers: Option<DuetSingers>,
    ) -> Result<Vec<PlaybackQueueEntry>, String> {
        let song = SongsStore::load_by_hashes(&[file_hash.to_string()])
            .into_iter()
            .next()
            .ok_or_else(|| "song not found".to_string())?;
        if !song.is_analyzed {
            return Err("song must be analyzed before it can be queued".to_string());
        }
        let id = self.next_id.fetch_add(1, Ordering::Relaxed).to_string();
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| "playback queue lock poisoned".to_string())?;

        let entry = PlaybackQueueEntry {
            id,
            song,
            tempo,
            key_offset,
            added_by,
            singers,
        };
        if add_to_front {
            entries.push_front(entry);
        } else {
            entries.push_back(entry);
        }

        Ok(entries.iter().cloned().collect())
    }

    /// Queues every analyzed song of a playlist, in its order, with the key and tempo saved for each.
    pub fn add_playlist(
        &self,
        playlist_id: &str,
        add_to_front: bool,
        added_by: Option<String>,
    ) -> Result<Vec<PlaybackQueueEntry>, String> {
        // An empty id would not filter anything and queue the whole library.
        if playlist_id.is_empty() {
            return Err("playlist not found".to_string());
        }
        let songs = SongsStore::load(&LoadSongsParams {
            search: None,
            filters: LibraryMenuFilters {
                playlist: Some(playlist_id.to_string()),
                status: Some("analyzed".to_string()),
                ..Default::default()
            },
            sort: None,
            skip: 0,
            take: i64::MAX as usize,
        })
        .processed;
        if songs.is_empty() {
            return Err("the playlist has no analyzed songs".to_string());
        }
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| "playback queue lock poisoned".to_string())?;

        let start = if add_to_front { 0 } else { entries.len() };
        for (offset, song) in songs.into_iter().enumerate() {
            let entry = PlaybackQueueEntry {
                id: self.next_id.fetch_add(1, Ordering::Relaxed).to_string(),
                tempo: song.tempo,
                key_offset: song.key_offset,
                song,
                added_by: added_by.clone(),
                singers: None,
            };
            entries.insert(start + offset, entry);
        }

        Ok(entries.iter().cloned().collect())
    }

    pub fn move_entry(
        &self,
        id: &str,
        target_index: usize,
    ) -> Result<Vec<PlaybackQueueEntry>, String> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| "playback queue lock poisoned".to_string())?;
        let source_index = entries
            .iter()
            .position(|entry| entry.id == id)
            .ok_or_else(|| "queue entry not found".to_string())?;

        if target_index >= entries.len() {
            return Err("queue position out of range".to_string());
        }

        let entry = entries
            .remove(source_index)
            .ok_or_else(|| "queue entry not found".to_string())?;
        let target_index = target_index.min(entries.len());
        entries.insert(target_index, entry);

        Ok(entries.iter().cloned().collect())
    }

    pub fn remove(&self, id: &str) -> Result<Vec<PlaybackQueueEntry>, String> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| "playback queue lock poisoned".to_string())?;

        entries.retain(|entry| entry.id != id);

        Ok(entries.iter().cloned().collect())
    }

    pub fn clear(&self) -> Result<Vec<PlaybackQueueEntry>, String> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| "playback queue lock poisoned".to_string())?;

        entries.clear();

        Ok(Vec::new())
    }
}
