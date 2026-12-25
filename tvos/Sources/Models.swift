import Foundation

struct Song: Codable, Hashable {
    let file_hash: String
    let title: String
    let artist: String
    let key: String?
    var tempo: Double
    let key_offset: Int
    let no_stems: Bool
    let is_video: Bool
    let duration_secs: Double
    let album_art_path: String?
}

struct QueueEntry: Codable, Identifiable, Hashable {
    let id: String
    let song: Song
    let tempo: Double
    let keyOffset: Int
    let addedBy: String?
}

struct Word: Codable, Hashable {
    let word: String
    let start: Double
    let end: Double
    /// Romanized reading (romaji, pinyin, romanized Hangul) of a word in another script.
    var reading: String?
}

struct Segment: Codable, Hashable {
    let text: String
    let start: Double
    let end: Double
    let words: [Word]
    let voice: String?
}

struct Transcript: Codable {
    let segments: [Segment]
}

struct AudioPaths: Codable {
    let instrumental: String
    let vocals: String?
}

struct LyricsFile: Codable {
    let lines: [String]
}

struct ShiftDone: Codable {
    let file_hash: String
    let key: String?
    let tempo: Double?
    let error: String?
}

struct RemoteInfo: Codable {
    let url: String?
    let invite: String?
}

struct ServerEvent {
    let type: String
    let payload: Data
}

struct PlaybackStatus: Codable {
    var active: Bool
    var paused: Bool
    var finished: Bool
    var hasNext: Bool
    var sessionPlayback: Bool
}

struct PlaybackProgress: Codable {
    var active: Bool
    var playing: Bool
    var paused: Bool
    var finished: Bool
    var hasNext: Bool
    var sessionPlayback: Bool
    var positionMs: Double
    var durationMs: Double
    var skipIntro: Bool
    var skipOutro: Bool
    var previousLineMs: Double?
    var nextLineMs: Double?
}

struct LyricsStyle: Codable {
    var font: String?
    var sung_color: String?
    var unsung_color: String?
    var effect: String?
    var backdrop: Bool?
}

struct BackgroundSelection: Codable {
    var kind: String
    var id: String?
}

/// The slice of the web app's settings that the TV follows.
struct WebConfig: Codable {
    var lyrics_style: LyricsStyle?
    var lyrics_vertical_position: String?
    var lyrics_horizontal_position: String?
    var lyrics_scale: Double?
    var lyrics_romanization_mode: String?
    var last_background: BackgroundSelection?
    var guide_volume: Double?
    var master_volume: Double?
    var auto_continue_queue: Bool?
    var queue_countdown_sec: Double?
}

struct ProfileStoreDTO: Codable {
    struct Score: Codable {
        let profile: String
        let score: Double
    }

    let profiles: [String]
    let scores: [Score]
}

struct ProfileStats {
    var sung = 0
    var best = 0
}
