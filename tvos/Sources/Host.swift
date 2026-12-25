import AVFoundation
import Foundation
import UIKit

struct UpNext {
    let entry: QueueEntry
    let deadline: Date
}

/// The Apple TV is the playback surface: it plays the queue and publishes its
/// state so phones can drive it, exactly as the browser playback tab does.
@MainActor
final class Host: ObservableObject {
    @Published var queue: [QueueEntry] = []
    @Published var current: Song?
    @Published var transcript: Transcript?
    /// Not published: it changes all the time, and each change would redraw every screen. Views read it on their own clock.
    var position: Double = 0
    @Published var playing = false
    @Published var paused = false
    @Published var finished = false
    @Published var notice: String?
    @Published var remote: RemoteInfo?
    @Published var queuedBy: String?
    @Published var videoPlayer: AVPlayer?
    @Published var menuVisible = false
    @Published var config = WebConfig()
    @Published var duration: Double = 0
    @Published var profileStats: [String: ProfileStats] = [:]
    /// Background picked from the web's remote controls; the web's own setting applies otherwise.
    @Published var themeOverride: String?
    /// The song about to start: shown with who asked for it while it loads and counts down.
    @Published var upNext: UpNext?
    @Published var art: UIImage?
    @Published var upNextArt: UIImage?
    @Published var toast: String?
    private let artCache = NSCache<NSString, UIImage>()
    /// Config writes run one after another, so two quick changes cannot overwrite each other.
    private var configWrites: Task<Void, Never> = Task {}
    private var guideVolume = 0.3
    private var masterVolume = 1.0

    let client: ServerClient
    private let engine = AVAudioEngine()
    private let instrumentalNode = AVAudioPlayerNode()
    private let vocalsNode = AVAudioPlayerNode()
    private var instrumentalFile: AVAudioFile?
    private var vocalsFile: AVAudioFile?
    private var files: [URL] = []
    private var tempoRatio: Double = 1
    private var basePosition: Double = 0
    private var startedAt: Double?
    private var clock: Task<Void, Never>?
    private var listener: Task<Void, Never>?
    private var lastPublish = Date.distantPast
    private var preparing = false
    private var delay = 0.0

    init(client: ServerClient) {
        self.client = client
        engine.attach(instrumentalNode)
        engine.attach(vocalsNode)
        vocalsNode.volume = 0
        // The engine stops by itself when the output changes, as when a Bluetooth speaker connects mid-song.
        NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.playing else { return }
                self.play(from: self.currentPosition())
            }
        }
    }

    func start() {
        client.connect()
        let events = client.events()
        listener = Task { [weak self] in
            for await event in events { self?.handle(event) }
        }
        clock = Task { [weak self] in
            while !Task.isCancelled {
                self?.tick()
                try? await Task.sleep(nanoseconds: 33_000_000)
            }
        }
        Task {
            await refreshQueue()
            remote = try? await client.remoteInfo()
            await refreshConfig()
            publishStatus()
        }
        Task {
            await refreshProfiles()
            var elapsed = 0
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 10_000_000_000)
                elapsed += 10
                try? await client.heartbeat()
                await refreshConfig()
                if elapsed % 300 == 0 { remote = (try? await client.remoteInfo()) ?? remote }
            }
        }
    }

    /// What the web shows next to this TV: the song on screen, or nothing when idle.
    private func announce() {
        let text = current.map { "\($0.title) — \($0.artist)" }
        Task { try? await client.heartbeat(nowPlaying: text, update: true) }
    }

    func rename(_ name: String) {
        TvIdentity.name = name
        announce()
    }

    func stop() {
        listener?.cancel()
        clock?.cancel()
        client.disconnect()
        teardown()
        Task { try? await client.invoke("set_playback_status", Self.encode(PlaybackStatus(active: false, paused: false, finished: false, hasNext: false, sessionPlayback: false))) }
    }

    // MARK: Remote events

    private func handle(_ event: ServerEvent) {
        let decoder = JSONDecoder()
        switch event.type {
        case "playback-queue-changed":
            if let entries = try? decoder.decode([QueueEntry].self, from: event.payload) {
                queue = entries
                publishStatus()
                Task { await refreshProfiles() }
            }
        case "playback-queue-play-requested":
            playNext()
        case "playback-command-requested":
            guard let object = try? JSONSerialization.jsonObject(with: event.payload) as? [String: Any], let command = object["command"] as? String else { return }
            switch command {
            case "pause": pause()
            case "resume": resume()
            case "next": playNext()
            case "exit": teardown()
            default: break
            }
        case "playback-control-requested":
            guard let object = try? JSONSerialization.jsonObject(with: event.payload) as? [String: Any], let type = object["type"] as? String else { return }
            switch type {
            case "seek": if let ms = object["positionMs"] as? Double { seek(ms / 1000) }
            case "set-guide-volume": if let volume = object["volume"] as? Double { setGuideVolume(volume) }
            case "set-master-volume": if let volume = object["volume"] as? Double { setMasterVolume(volume) }
            case "select-theme": if let key = object["key"] as? String, shaderNames.contains(String(key.dropFirst(7))), key.hasPrefix("shader:") { themeOverride = key; publishOptions() }
            default: break
            }
        default: break
        }
    }

    /// The web app owns the settings; the server has no change event, so the TV re-reads them.
    func refreshConfig() async {
        guard let loaded = try? await client.call("load_config", as: WebConfig.self) else { return }
        let before = themeKey
        config = loaded
        if current != nil, themeKey != before { publishOptions() }
    }

    func refreshProfiles() async {
        guard let store = try? await client.call("load_profiles", as: ProfileStoreDTO.self) else { return }
        var stats: [String: ProfileStats] = [:]
        for name in store.profiles { stats[name] = ProfileStats() }
        for score in store.scores {
            stats[score.profile, default: ProfileStats()].sung += 1
            stats[score.profile, default: ProfileStats()].best = max(stats[score.profile]?.best ?? 0, Int(score.score))
        }
        profileStats = stats
    }

    private func setGuideVolume(_ value: Double) {
        guideVolume = min(max(value, 0), 1)
        vocalsNode.volume = Float(guideVolume)
        updateConfig(["guide_volume": guideVolume])
        publishOptions()
    }

    private func setMasterVolume(_ value: Double) {
        masterVolume = min(max(value, 0), 1)
        engine.mainMixerNode.outputVolume = Float(masterVolume)
        updateConfig(["master_volume": masterVolume])
        publishOptions()
    }

    /// Volumes are web settings too, so a change from any screen is saved where the web reads them.
    private func updateConfig(_ changes: [String: Any]) {
        let previous = configWrites
        configWrites = Task {
            await previous.value
            guard let data = try? await client.invoke("load_config"),
                  var raw = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
            for (key, value) in changes { raw[key] = value }
            _ = try? await client.invoke("save_config", ["config": raw])
        }
    }

    private var themeKey: String { themeOverride ?? "shader:\(shaderName(for: config.last_background))" }

    /// What the web's playback controls show for this TV. It has no microphone, so those controls stay hidden.
    private func publishOptions() {
        let options: [String: Any] = [
            "guideVolume": guideVolume, "masterVolume": masterVolume, "guideAvailable": vocalsFile != nil,
            "multiplayer": false, "micAvailable": false, "micEnabled": false, "micMonitorEnabled": false,
            "selectedMicId": NSNull(), "microphones": [Any](),
            "themes": shaderNames.map { ["key": "shader:\($0)", "label": $0.capitalized] },
            "themeKey": themeKey, "flavors": [Any](), "flavorKey": "", "flavorAvailable": false,
        ]
        Task { try? await client.invoke("set_playback_options", options) }
    }

    private func refreshQueue() async {
        if let entries = try? await client.call("load_playback_queue", as: [QueueEntry].self) { queue = entries }
    }

    // MARK: Starting a song

    func playNext(countdown override: Double? = nil) {
        guard !preparing, let entry = queue.first else { return }
        preparing = true
        notice = nil
        teardown()
        let countdown = override ?? min(max(config.queue_countdown_sec ?? 5, 0), 15)
        upNext = UpNext(entry: entry, deadline: Date().addingTimeInterval(countdown))
        upNextArt = nil
        menuVisible = false
        Task { upNextArt = await loadArt(entry.song.album_art_path) }
        Task {
            defer { preparing = false }
            do {
                let song = try await prepare(entry)
                queue = try await client.call("remove_playback_queue_entry", ["id": entry.id], as: [QueueEntry].self)
                try await loadAudio(song)
                let remaining = upNext?.deadline.timeIntervalSinceNow ?? 0
                if remaining > 0 { try? await Task.sleep(nanoseconds: UInt64(remaining * 1_000_000_000)) }
                guard upNext != nil else { return teardown() }
                startPlayback(song, queuedBy: entry.addedBy)
                upNext = nil
            } catch {
                upNext = nil
                notice = "Não foi possível tocar: \(error.localizedDescription)"
                publishStatus()
            }
        }
    }

    // MARK: Choosing songs on the TV

    func showToast(_ text: String) {
        toast = text
        Task {
            try? await Task.sleep(nanoseconds: 2_500_000_000)
            if toast == text { toast = nil }
        }
    }

    /// Songs picked on the TV are queued for nobody in particular: no profile is attached.
    private func addToQueue(_ song: Song, toFront: Bool) async throws {
        queue = try await client.call("add_playback_queue_entry", [
            "fileHash": song.file_hash, "tempo": song.tempo, "keyOffset": song.key_offset,
            "addToFront": toFront, "addedBy": NSNull(),
        ], as: [QueueEntry].self)
    }

    func enqueue(_ song: Song) {
        Task {
            do {
                try await addToQueue(song, toFront: false)
                showToast("“\(song.title)” entrou na fila")
            } catch {
                showToast("Não foi possível adicionar: \(error.localizedDescription)")
            }
        }
    }

    func playNow(_ song: Song) {
        Task {
            do {
                try await addToQueue(song, toFront: true)
                playNext(countdown: 0)
            } catch {
                showToast("Não foi possível tocar: \(error.localizedDescription)")
            }
        }
    }

    /// Puts a whole playlist ahead of what is queued and starts it.
    func playPlaylist(_ id: String) {
        Task {
            do {
                queue = try await client.call("add_playlist_to_queue", ["playlist": id, "addToFront": true, "addedBy": NSNull()], as: [QueueEntry].self)
                playNext(countdown: 0)
            } catch {
                showToast("Não foi possível tocar: \(error.localizedDescription)")
            }
        }
    }

    func moveToFront(_ id: String) {
        Task { if let next = try? await client.call("move_playback_queue_entry", ["id": id, "targetIndex": 0], as: [QueueEntry].self) { queue = next } }
    }

    func removeFromQueue(_ id: String) {
        Task { if let next = try? await client.call("remove_playback_queue_entry", ["id": id], as: [QueueEntry].self) { queue = next } }
    }

    func loadArt(_ path: String?) async -> UIImage? {
        guard let path, !path.isEmpty else { return nil }
        if let cached = artCache.object(forKey: path as NSString) { return cached }
        guard let data = try? await client.imageData(path), let image = UIImage(data: data) else { return nil }
        artCache.setObject(image, forKey: path as NSString)
        return image
    }

    /// Applies the queued key and tempo the same way the browser does.
    private func prepare(_ entry: QueueEntry) async throws -> Song {
        var song = entry.song
        if entry.keyOffset != song.key_offset, let key = song.key, !key.isEmpty {
            let names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
            let ratio = pow(2.0, Double(entry.keyOffset) / 12.0)
            let root = key.hasSuffix("m") ? String(key.dropLast()) : key
            let target = names.firstIndex(of: root).map { names[(($0 + entry.keyOffset) % 12 + 12) % 12] + (key.hasSuffix("m") ? "m" : "") } ?? key
            let args: [String: Any] = ["fileHash": song.file_hash, "key": target, "pitchRatio": ratio, "keyOffset": entry.keyOffset]
            song.tempo = try await shift("shift_key", "shift-key-done", song.file_hash, args).tempo ?? song.tempo
        }
        if entry.tempo != entry.song.tempo {
            song.tempo = try await shift("shift_tempo", "shift-tempo-done", song.file_hash, ["fileHash": song.file_hash, "tempo": entry.tempo]).tempo ?? entry.tempo
        }
        return song
    }

    private func shift(_ command: String, _ doneEvent: String, _ hash: String, _ args: [String: Any]) async throws -> ShiftDone {
        let events = client.events()
        try await client.invoke(command, args)
        for await event in events where event.type == doneEvent {
            guard let done = try? JSONDecoder().decode(ShiftDone.self, from: event.payload), done.file_hash == hash else { continue }
            if let error = done.error, !error.isEmpty { throw ApiError(message: error) }
            return done
        }
        throw ApiError(message: "Conexão perdida durante o ajuste de tom/tempo")
    }

    private func loadAudio(_ song: Song) async throws {
        let events = client.events()
        try await client.invoke("ensure_mp3_stems", ["fileHash": song.file_hash])
        for await event in events where event.type == "stems-ready" {
            guard let object = try? JSONSerialization.jsonObject(with: event.payload) as? [String: Any], object["file_hash"] as? String == song.file_hash else { continue }
            if let error = object["error"] as? String, !error.isEmpty { throw ApiError(message: error) }
            break
        }
        let paths = try await client.call("get_audio_paths", ["fileHash": song.file_hash], as: AudioPaths.self)
        transcript = try? await client.call("load_transcript", ["fileHash": song.file_hash], as: Transcript.self)
        let instrumental = try await client.download(paths.instrumental)
        files = [instrumental]
        instrumentalFile = try AVAudioFile(forReading: instrumental)
        if let vocals = paths.vocals {
            let local = try await client.download(vocals)
            files.append(local)
            vocalsFile = try AVAudioFile(forReading: local)
        }
        try AVAudioSession.sharedInstance().setCategory(.playback)
        try AVAudioSession.sharedInstance().setActive(true)
        guard let instrumentalFile else { return }
        engine.connect(instrumentalNode, to: engine.mainMixerNode, format: instrumentalFile.processingFormat)
        if let vocalsFile { engine.connect(vocalsNode, to: engine.mainMixerNode, format: vocalsFile.processingFormat) }
        await refreshConfig()
        guideVolume = min(max(config.guide_volume ?? 0.3, 0), 1)
        masterVolume = min(max(config.master_volume ?? 1, 0), 1)
        vocalsNode.volume = Float(guideVolume)
        engine.mainMixerNode.outputVolume = Float(masterVolume)
        engine.prepare()
        try engine.start()
        duration = Double(instrumentalFile.length) / instrumentalFile.processingFormat.sampleRate
    }

    private func startPlayback(_ song: Song, queuedBy: String?) {
        current = song
        self.queuedBy = queuedBy
        tempoRatio = song.tempo.isFinite && song.tempo > 0 ? song.tempo : 1
        menuVisible = false
        finished = false
        paused = false
        art = upNextArt
        if art == nil { Task { art = await loadArt(song.album_art_path) } }
        play(from: 0)
        loadVideo(song)
        announce()
        publishOptions()
    }

    private func loadVideo(_ song: Song) {
        guard song.is_video else { return }
        let hash = song.file_hash
        Task {
            guard let path = try? await client.call("ensure_playable_source_video", ["fileHash": hash], as: String?.self), current?.file_hash == hash,
                  let local = try? await client.download(path) else { return }
            guard current?.file_hash == hash else {
                try? FileManager.default.removeItem(at: local)
                return
            }
            files.append(local)
            let player = AVPlayer(url: local)
            player.isMuted = true
            player.volume = 0
            videoPlayer = player
        }
    }

    /// The source video follows the audio clock: its time is the audio time scaled by the tempo ratio.
    private func syncVideo() {
        guard let player = videoPlayer else { return }
        guard playing else {
            if player.rate != 0 { player.pause() }
            return
        }
        let target = max(0, position * tempoRatio)
        let drift = abs(player.currentTime().seconds - target)
        if player.rate == 0 || drift > 0.5 {
            player.seek(to: CMTime(seconds: target, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
            player.rate = Float(min(max(tempoRatio, 0.25), 4))
        }
    }

    // MARK: Transport

    private func play(from seconds: Double) {
        guard let instrumentalFile else { return }
        if !engine.isRunning {
            do { try engine.start() } catch {
                notice = "O som parou: \(error.localizedDescription)"
                basePosition = seconds
                position = seconds
                startedAt = nil
                playing = false
                paused = true
                return publishStatus()
            }
        }
        let pairs: [(AVAudioPlayerNode, AVAudioFile)] = [(instrumentalNode, instrumentalFile)] + (vocalsFile.map { [(vocalsNode, $0)] } ?? [])
        for (node, file) in pairs {
            node.stop()
            let rate = file.processingFormat.sampleRate
            let start = min(AVAudioFramePosition(seconds * rate), file.length)
            let frames = AVAudioFrameCount(max(0, file.length - start))
            if frames > 0 { node.scheduleSegment(file, startingFrame: start, frameCount: frames, at: nil) }
        }
        let host = mach_absolute_time() + AVAudioTime.hostTime(forSeconds: 0.15)
        pairs.forEach { $0.0.play(at: AVAudioTime(hostTime: host)) }
        basePosition = seconds
        delay = AudioDelay.total
        startedAt = AVAudioTime.seconds(forHostTime: host)
        playing = true
        paused = false
        position = seconds
        publishStatus()
    }

    func pause() {
        guard playing else { return }
        basePosition = currentPosition()
        position = basePosition
        instrumentalNode.pause()
        vocalsNode.pause()
        startedAt = nil
        playing = false
        paused = true
        publishStatus()
    }

    func resume() {
        guard paused else { return }
        play(from: basePosition)
    }

    func toggle() { paused ? resume() : pause() }

    func seek(_ seconds: Double) {
        guard current != nil else { return }
        let target = min(max(seconds, 0), duration)
        if paused { basePosition = target; position = target; return }
        play(from: target)
    }

    private func teardown() {
        instrumentalNode.stop()
        vocalsNode.stop()
        engine.stop()
        videoPlayer?.pause()
        videoPlayer = nil
        defer { announce() }
        files.forEach { try? FileManager.default.removeItem(at: $0) }
        files = []
        instrumentalFile = nil
        vocalsFile = nil
        current = nil
        upNext = nil
        art = nil
        transcript = nil
        playing = false
        paused = false
        finished = false
        startedAt = nil
        position = 0
        publishStatus()
    }

    func exit() { teardown() }

    /// What was sent to the output so far or, with its delay, what is being heard.
    private func currentPosition(delay: Double = 0) -> Double {
        guard let startedAt else { return basePosition }
        return min(duration, basePosition + max(0, AVAudioTime.seconds(forHostTime: mach_absolute_time()) - startedAt - delay))
    }

    /// Where the song is right now, for what is redrawn on every frame.
    var livePosition: Double { playing ? currentPosition(delay: delay) : position }

    private func tick() {
        syncVideo()
        guard playing else { return }
        position = currentPosition(delay: delay)
        if duration > 0, position >= duration - 0.05 {
            playing = false
            finished = true
            startedAt = nil
            publishStatus()
            afterFinish()
            return
        }
        if Date().timeIntervalSince(lastPublish) >= 1 {
            // A Bluetooth output settles its latency, or takes over, with the song already playing.
            delay = AudioDelay.total
            publishProgress()
        }
    }

    /// Follows the web setting for continuing the queue; otherwise returns to the idle screen.
    private func afterFinish() {
        let hash = current?.file_hash
        let continues = config.auto_continue_queue == true && !queue.isEmpty
        Task {
            try? await Task.sleep(nanoseconds: (continues ? 3 : 8) * 1_000_000_000)
            guard finished, current?.file_hash == hash else { return }
            if continues, !queue.isEmpty { playNext() } else { teardown() }
        }
    }

    // MARK: Publishing to phones

    private var status: PlaybackStatus {
        PlaybackStatus(active: current != nil, paused: paused, finished: finished, hasNext: !queue.isEmpty, sessionPlayback: true)
    }

    private func publishStatus() {
        let status = status
        Task { try? await client.invoke("set_playback_status", Self.encode(status)) }
        publishProgress()
    }

    private func publishProgress() {
        lastPublish = Date()
        let progress = PlaybackProgress(
            active: current != nil, playing: playing, paused: paused, finished: finished, hasNext: !queue.isEmpty,
            sessionPlayback: true, positionMs: (position * 1000).rounded(), durationMs: (duration * 1000).rounded(),
            skipIntro: false, skipOutro: false, previousLineMs: nil, nextLineMs: nil)
        Task { try? await client.invoke("set_playback_progress", Self.encode(progress)) }
    }

    private static func encode<T: Encodable>(_ value: T) -> [String: Any] {
        (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(value))) as? [String: Any] ?? [:]
    }
}
