/// Commands a phone session limited to the queue may dispatch. Everything else
/// in `app-api` stays host-only.
pub(crate) const REMOTE_COMMANDS: &[&str] = &[
    "load_playback_queue",
    "add_playback_queue_entry",
    "move_playback_queue_entry",
    "remove_playback_queue_entry",
    "clear_playback_queue",
    "load_songs",
    "load_library_menu_items",
    "search_catalogue",
    "load_profiles",
    "load_interface_language",
    "load_remote_microphones",
    "load_playback_status",
    "load_playback_progress",
    "load_playback_options",
    "request_playback_command",
    "request_playback_control",
    "request_queue_playback",
    "load_quiz",
    "join_quiz",
    "answer_quiz",
];
