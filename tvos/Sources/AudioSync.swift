import AVFoundation
import AVKit
import SwiftUI

/// How long after being sent the sound is heard: what the system reports for the current output plus
/// the correction measured with an iPhone, since Bluetooth speakers often report less than they take.
enum AudioDelay {
    static let range = -500...1000

    private static var output: AVAudioSessionPortDescription? { AVAudioSession.sharedInstance().currentRoute.outputs.first }
    private static var key: String { "sabia.tv.delay.\(output?.uid ?? "")" }

    static var outputName: String { output?.portName ?? "Saída de som" }
    static var systemMs: Int { Int((AVAudioSession.sharedInstance().outputLatency * 1000).rounded()) }

    /// Each output keeps its own correction, in milliseconds.
    static var correctionMs: Int {
        get { UserDefaults.standard.integer(forKey: key) }
        set { UserDefaults.standard.set(min(max(newValue, range.lowerBound), range.upperBound), forKey: key) }
    }

    static var total: Double { AVAudioSession.sharedInstance().outputLatency + Double(correctionMs) / 1000 }
}

/// What the microphone heard, by the clock the beeps are scheduled on.
private final class Recording: @unchecked Sendable {
    private let lock = NSLock()
    private var parts: [(at: Double, samples: [Float])] = []

    func listen(to input: AVAudioInputNode, format: AVAudioFormat) {
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 10), format: format) { [self] buffer, when in
            guard let data = buffer.floatChannelData?[0] else { return }
            let samples = Array(UnsafeBufferPointer(start: data, count: Int(buffer.frameLength)))
            lock.lock()
            parts.append((AVAudioTime.seconds(forHostTime: when.hostTime), samples))
            lock.unlock()
        }
    }

    func samples(from start: Double, seconds: Double, rate: Double) -> [Float] {
        lock.lock()
        defer { lock.unlock() }
        var all = [Float](repeating: 0, count: Int(seconds * rate))
        for part in parts {
            let first = Int(((part.at - start) * rate).rounded())
            for (i, sample) in part.samples.enumerated() where all.indices.contains(first + i) { all[first + i] = sample }
        }
        return all
    }
}

/// A beep every `period`, timed with the iPhone's microphone and shown as a flash on screen.
@MainActor
final class SyncBeep: ObservableObject {
    nonisolated static let period = 2.0
    nonisolated static let length = 0.1
    private nonisolated static let tone = 1000.0
    /// Bluetooth speakers mute themselves in silence and swallow a short beep, so a faint hum keeps them awake.
    private nonisolated static let hum = 220.0
    /// The first beep is not timed: a Bluetooth speaker waking up swallows part of it.
    private nonisolated static let timed = 1...5

    @Published var message: String?
    @Published var measuring = false
    private var engine = AVAudioEngine()
    private var node = AVAudioPlayerNode()
    private var startedAt: Double?
    private var measurement: Task<Void, Never>?
    private var output: AVAudioSession.Port?

    private var microphone: AVAudioSessionPortDescription? {
        AVAudioSession.sharedInstance().availableInputs?.first { $0.portType == .continuityMicrophone }
    }

    /// Measures right away when an iPhone is already connected; otherwise returns true for one to be picked.
    func begin() async -> Bool {
        guard await AVAudioApplication.requestRecordPermission() else {
            message = "O Sabiá não tem permissão para usar o microfone"
            return false
        }
        do {
            let session = AVAudioSession.sharedInstance()
            stop()
            try session.setCategory(.playback)
            try session.setActive(true)
            output = session.currentRoute.outputs.first?.portType
        } catch {
            message = error.localizedDescription
            return false
        }
        guard allowsRecording() else { return true }
        measure()
        return false
    }

    /// The system refuses to record until an iPhone is connected, and only then lists its microphone.
    /// Without A2DP the beep would leave the Bluetooth speaker, or reach it as a phone call.
    private func allowsRecording() -> Bool {
        do {
            try AVAudioSession.sharedInstance().setCategory(.playAndRecord, options: [.allowBluetoothA2DP, .allowAirPlay])
            try AVAudioSession.sharedInstance().setActive(true)
        } catch { return false }
        return microphone != nil
    }

    func close() {
        measurement?.cancel()
        stop()
        try? AVAudioSession.sharedInstance().setCategory(.playback)
    }

    private func stop() {
        node.stop()
        engine.stop()
        startedAt = nil
    }

    private func play(listening: Bool) throws -> Recording? {
        stop()
        engine = AVAudioEngine()
        node = AVAudioPlayerNode()
        let rate = 48_000.0
        let frames = AVAudioFrameCount(rate * Self.period)
        guard let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames), let samples = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = frames
        for i in 0..<Int(frames) {
            let angle = 2 * .pi * Double(i) / rate
            samples[i] = Float(0.02 * sin(Self.hum * angle) + (Double(i) < rate * Self.length ? 0.5 * sin(Self.tone * angle) : 0))
        }
        engine.attach(node)
        engine.connect(node, to: engine.mainMixerNode, format: format)
        var recording: Recording?
        if listening {
            let heard = engine.inputNode.outputFormat(forBus: 0)
            guard heard.sampleRate > 0, heard.channelCount > 0 else { throw ApiError(message: "O microfone do iPhone não respondeu") }
            recording = Recording()
            recording?.listen(to: engine.inputNode, format: heard)
        }
        try engine.start()
        node.scheduleBuffer(buffer, at: nil, options: .loops)
        // Ahead enough for a slow output to be running: a start time already past plays late.
        let host = mach_absolute_time() + AVAudioTime.hostTime(forSeconds: 1)
        node.play(at: AVAudioTime(hostTime: host))
        startedAt = AVAudioTime.seconds(forHostTime: host)
        return recording
    }

    func measure() {
        measurement?.cancel()
        measuring = true
        message = "Conectando ao microfone do iPhone…"
        measurement = Task {
            do {
                let correction = try await listen()
                // Back on the output the songs use, which is the one that keeps the correction.
                stop()
                try AVAudioSession.sharedInstance().setCategory(.playback)
                AudioDelay.correctionMs = correction
                _ = try play(listening: false)
            } catch {
                if Task.isCancelled { return }
                stop()
                message = error.localizedDescription
            }
            measuring = false
        }
    }

    /// The iPhone shows up as an input, and then as the route, some time after it is picked.
    private func wait(upTo seconds: Double, for ready: () -> Bool) async throws {
        for _ in 0..<Int(seconds * 10) where !ready() { try await Task.sleep(nanoseconds: 100_000_000) }
        guard ready() else { throw ApiError(message: "O microfone do iPhone não respondeu") }
    }

    private func listen() async throws -> Int {
        let session = AVAudioSession.sharedInstance()
        try await wait(upTo: 15) { allowsRecording() }
        try session.setPreferredInput(microphone)
        try await wait(upTo: 5) { session.currentRoute.inputs.contains { $0.portType == .continuityMicrophone } }
        // The new route stops an engine started before it settles.
        try await Task.sleep(nanoseconds: 1_000_000_000)
        let recording = try play(listening: true)
        message = "Medindo… deixe o iPhone perto da caixa de som, em silêncio"
        let seconds = Double(Self.timed.upperBound + 1) * Self.period
        try await Task.sleep(nanoseconds: UInt64((seconds + 1.5) * 1_000_000_000))
        guard engine.isRunning else { throw ApiError(message: "O som parou durante a medição. Tente de novo") }
        guard session.currentRoute.outputs.first?.portType == output else { throw ApiError(message: "A saída de som mudou durante a medição") }
        let rate = engine.inputNode.outputFormat(forBus: 0).sampleRate
        guard let recording, let startedAt, rate > 0 else { throw ApiError(message: "O microfone do iPhone não respondeu") }
        let samples = recording.samples(from: startedAt + session.inputLatency, seconds: seconds, rate: rate)
        guard let delay = await Task.detached(operation: { Self.delay(in: samples, rate: rate) }).value else {
            throw ApiError(message: "Não ouvi os bipes. Aumente o volume, aproxime o iPhone da caixa e tente de novo")
        }
        let measured = Int((delay * 1000).rounded())
        let correction = measured - AudioDelay.systemMs
        guard AudioDelay.range.contains(correction) else { throw ApiError(message: "Medi \(measured) ms, fora do que dá para ajustar. Tente de novo") }
        message = "Pronto. A caixa atrasa \(measured) ms e a letra já está ajustada"
        return correction
    }

    /// Seconds from a beep being sent to being heard, or nil when the beeps are not clear or do not agree.
    /// `samples` start when the first beep was sent.
    nonisolated static func delay(in samples: [Float], rate: Double) -> Double? {
        // Running sums of the tone's two phases: the strength of the tone in any stretch is one subtraction away.
        var phases = [SIMD2<Double>](repeating: .zero, count: samples.count + 1)
        for (i, sample) in samples.enumerated() {
            let angle = 2 * .pi * tone * Double(i) / rate
            phases[i + 1] = phases[i] + SIMD2(cos(angle), sin(angle)) * Double(sample)
        }
        let beep = Int(length * rate)
        let early = 0.1
        let heard = timed.compactMap { k -> Double? in
            let sent = Double(k) * period
            var best = (strength: 0.0, at: 0), sum = 0.0, count = 0.0
            for i in stride(from: Int((sent - early) * rate), to: min(Int((sent + period - early - length) * rate), samples.count - beep), by: max(1, Int(rate / 2000))) {
                let part = phases[i + beep] - phases[i]
                let strength = (part * part).sum().squareRoot()
                sum += strength
                count += 1
                if strength > best.strength { best = (strength, i) }
            }
            return best.strength > 4 * sum / max(count, 1) ? Double(best.at) / rate - sent : nil
        }.sorted()
        guard !heard.isEmpty else { return nil }
        let middle = heard[heard.count / 2]
        return heard.filter { abs($0 - middle) < 0.03 }.count >= 3 ? middle : nil
    }

    var isHeard: Bool {
        guard let startedAt else { return false }
        let elapsed = AVAudioTime.seconds(forHostTime: mach_absolute_time()) - startedAt - AudioDelay.total
        return elapsed >= 0 && elapsed.truncatingRemainder(dividingBy: Self.period) < Self.length
    }
}

/// Beeps on the speaker, times them with the iPhone's microphone and saves the delay. The flash follows it.
struct AudioSyncScreen: View {
    @StateObject private var beep = SyncBeep()
    @State private var picking = false

    var body: some View {
        VStack(spacing: 40) {
            Text("Sincronizar o som").font(.system(size: 54, weight: .bold))
            TimelineView(.animation) { _ in
                VStack(spacing: 30) {
                    Circle().fill(.white.opacity(beep.isHeard ? 1 : 0.12)).frame(width: 300, height: 300)
                    Text("\(AudioDelay.outputName): \(AudioDelay.systemMs) ms do sistema, ajuste de \(AudioDelay.correctionMs) ms")
                        .font(.system(size: 26).monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            Text(beep.message ?? "O iPhone ouve alguns bipes da caixa de som e a TV acerta o atraso sozinha.").font(.system(size: 30))
            if AVContinuityDevicePickerViewController.isSupported {
                Button("Medir com o iPhone") { Task { picking = await beep.begin() } }.disabled(beep.measuring)
            } else {
                Text("Esta Apple TV não consegue usar o microfone do iPhone.").font(.system(size: 26)).foregroundStyle(.orange)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black.ignoresSafeArea())
        .continuityDevicePicker(isPresented: $picking) { if $0 != nil { beep.measure() } }
        .onDisappear { beep.close() }
    }
}
