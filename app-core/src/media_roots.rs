//! Which local files the web server's media routes may hand out.

use std::path::PathBuf;

use crate::config::{AppConfig, LibrarySource};

/// Directories a local-file media request may resolve into. The `/api/asset`
/// and `/media` routes check against this one list, so the media routes
/// cannot drift apart on which folders they serve.
///
/// The songs and videos caches default to subfolders of the data folder, but
/// `cache_paths` in the config relocates each one independently, so a
/// relocated cache sits outside every other root and needs its own entry.
/// Nothing under the model or vendor caches is requested through these media
/// routes, so they are not listed.
pub fn local_media_roots() -> Vec<PathBuf> {
    let config = AppConfig::load();
    let mut roots = vec![
        crate::cache::sabia_dir(),
        // Default location, kept even when `data_path` points elsewhere.
        crate::cache::default_sabia_dir(),
        config.effective_data_path(),
        // Stems, transcripts, lyrics, covers, key/tempo variants, and
        // transcoded source video.
        crate::cache::songs_cache_dir(),
        // Downloaded background videos.
        crate::cache::videos_dir(),
    ];
    // Folder-library songs are streamed from wherever they were scanned.
    if let Some(LibrarySource::Folder { path }) = config.library_source.as_ref() {
        roots.push(path.clone());
    }
    roots
}
