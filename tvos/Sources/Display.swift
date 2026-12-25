import AVFoundation
import SwiftUI

// MARK: Background

let shaderNames = ["plasma", "waves", "nebula", "starfield", "sonar", "voronoi", "vortex", "metaballs"]

/// The web's chosen shader when the TV has it, otherwise the web's default (the first one).
func shaderName(for selection: BackgroundSelection?, override: String? = nil) -> String {
    if let override, override.hasPrefix("shader:"), shaderNames.contains(String(override.dropFirst(7))) { return String(override.dropFirst(7)) }
    if selection?.kind == "built_in_shader", let id = selection?.id, shaderNames.contains(id) { return id }
    return shaderNames[0]
}

func stableHash(_ text: String) -> Int {
    text.utf8.reduce(5381) { ($0 &* 33) &+ Int($1) } & 0x7fffffff
}

/// Drawn small and enlarged: point by point in 4K, one frame takes the Apple TV several times longer than it lasts.
struct ShaderBackground: View {
    let name: String
    @State private var start = Date()
    private let shrink: CGFloat = 2

    var body: some View {
        GeometryReader { proxy in
            let size = CGSize(width: proxy.size.width / shrink, height: proxy.size.height / shrink)
            TimelineView(.animation) { context in
                Rectangle().fill(.black)
                    .colorEffect(ShaderLibrary[dynamicMember: name](
                        .float2(Float(size.width), Float(size.height)), .float(Float(context.date.timeIntervalSince(start)))
                    ))
                    .frame(width: size.width, height: size.height)
                    .drawingGroup(opaque: true)
                    .scaleEffect(shrink, anchor: .topLeading)
            }
        }
    }
}

private final class PlayerLayerView: UIView {
    override class var layerClass: AnyClass { AVPlayerLayer.self }
}

struct VideoLayer: UIViewRepresentable {
    let player: AVPlayer

    func makeUIView(context: Context) -> UIView {
        let view = PlayerLayerView()
        let layer = view.layer as! AVPlayerLayer
        layer.player = player
        layer.videoGravity = .resizeAspectFill
        return view
    }

    func updateUIView(_ view: UIView, context: Context) {
        (view.layer as! AVPlayerLayer).player = player
    }
}

struct BackgroundView: View {
    @ObservedObject var host: Host

    var body: some View {
        ZStack {
            ShaderBackground(name: shaderName(for: host.config.last_background, override: host.themeOverride))
            if let player = host.videoPlayer {
                VideoLayer(player: player)
                Color.black.opacity(0.35)
            }
        }
        .animation(.easeInOut(duration: 0.6), value: host.videoPlayer != nil)
        .ignoresSafeArea()
    }
}

// MARK: Profiles

struct ProfileBadge: View {
    let name: String
    var size: CGFloat = 52

    var body: some View {
        Text(String(name.trimmingCharacters(in: .whitespaces).first.map { String($0) } ?? "?").uppercased())
            .font(.system(size: size * 0.5, weight: .bold, design: .rounded))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Circle().fill(Color(hue: Double(stableHash(name) % 360) / 360, saturation: 0.6, brightness: 0.75)))
            .overlay(Circle().stroke(.white.opacity(0.6), lineWidth: 2))
            .accessibilityHidden(true)
    }
}

// MARK: Top-left info

struct ArtView: View {
    let image: UIImage?
    let size: CGFloat

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                ZStack {
                    Color.white.opacity(0.14)
                    Image(systemName: "music.note").font(.system(size: size * 0.4)).foregroundStyle(.white.opacity(0.7))
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.1))
        .shadow(color: .black.opacity(0.45), radius: 10, y: 4)
        .accessibilityHidden(true)
    }
}

struct InfoPanel: View {
    @ObservedObject var host: Host

    var body: some View {
        if let song = host.current {
            HStack(alignment: .center, spacing: 24) {
                ArtView(image: host.art, size: 150)
                VStack(alignment: .leading, spacing: 8) {
                    Text(song.title).font(.system(size: 42, weight: .bold)).lineLimit(2)
                    Text(song.artist).font(.system(size: 28, weight: .medium)).opacity(0.8).lineLimit(1)
                    TimelineView(.periodic(from: .now, by: 0.25)) { _ in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 14) {
                                Text("\(clock(host.position)) / \(clock(host.duration))")
                                    .font(.system(size: 26, weight: .semibold).monospacedDigit())
                                Image(systemName: host.paused ? "pause.fill" : host.finished ? "checkmark" : "play.fill").font(.system(size: 22))
                            }
                            ProgressView(value: min(host.position, max(host.duration, 1)), total: max(host.duration, 1))
                                .progressViewStyle(.linear)
                                .tint(.white)
                                .frame(width: 480)
                        }
                    }
                }
            }
            .foregroundStyle(.white)
            .shadow(color: .black.opacity(0.75), radius: 6, x: 0, y: 2)
        }
    }

    private func clock(_ seconds: Double) -> String {
        let total = max(0, Int(seconds.rounded(.down)))
        return String(format: "%d:%02d", total / 60, total % 60)
    }
}

// MARK: Between songs

/// Shown while the next song loads and counts down: who sings it, with the name in plain sight.
struct UpNextView: View {
    @ObservedObject var host: Host
    let upNext: UpNext

    var body: some View {
        let song = upNext.entry.song
        VStack(spacing: 26) {
            Text("A seguir").font(.system(size: 32, weight: .semibold)).textCase(.uppercase).tracking(5).opacity(0.75)
            ArtView(image: host.upNextArt, size: 330)
            VStack(spacing: 6) {
                Text(song.title).font(.system(size: 60, weight: .bold)).lineLimit(2).multilineTextAlignment(.center)
                Text(song.artist).font(.system(size: 34, weight: .medium)).opacity(0.8)
            }
            if let name = upNext.entry.addedBy, !name.isEmpty {
                HStack(spacing: 22) {
                    ProfileBadge(name: name, size: 96)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Vez de").font(.system(size: 28)).opacity(0.75)
                        Text(name).font(.system(size: 58, weight: .bold)).lineLimit(1)
                        if let stats = host.profileStats[name], stats.sung > 0 {
                            Text("\(stats.sung) \(stats.sung == 1 ? "música cantada" : "músicas cantadas") · recorde \(stats.best)")
                                .font(.system(size: 22)).opacity(0.7)
                        }
                    }
                }
            }
            TimelineView(.periodic(from: .now, by: 0.25)) { context in
                let left = max(0, Int(ceil(upNext.deadline.timeIntervalSince(context.date))))
                if left > 0 {
                    Text("\(left)")
                        .font(.system(size: 64, weight: .bold, design: .rounded))
                        .frame(width: 110, height: 110)
                        .background(Circle().fill(.white.opacity(0.18)))
                } else {
                    ProgressView()
                }
            }
        }
        .foregroundStyle(.white)
        .shadow(color: .black.opacity(0.7), radius: 6, y: 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black.opacity(0.5))
    }
}

// MARK: Lyrics

private extension Color {
    init(hex: String?, fallback: Color) {
        guard let hex, hex.count == 7, hex.hasPrefix("#"), let value = Int(hex.dropFirst(), radix: 16) else { self = fallback; return }
        self.init(red: Double((value >> 16) & 255) / 255, green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
}

private struct FlowLayout: Layout {
    var spacing: CGFloat
    var lineSpacing: CGFloat
    var alignment: HorizontalAlignment

    private func rows(_ subviews: Subviews, width: CGFloat) -> [[Int]] {
        var rows: [[Int]] = [[]]
        var used: CGFloat = 0
        for (index, subview) in subviews.enumerated() {
            let size = subview.sizeThatFits(.unspecified)
            if used > 0, used + spacing + size.width > width + 1 {
                rows.append([])
                used = 0
            }
            rows[rows.count - 1].append(index)
            used += (used > 0 ? spacing : 0) + size.width
        }
        return rows
    }

    private func extent(_ row: [Int], _ subviews: Subviews) -> (width: CGFloat, height: CGFloat) {
        let sizes = row.map { subviews[$0].sizeThatFits(.unspecified) }
        return (sizes.reduce(0) { $0 + $1.width } + spacing * CGFloat(max(0, sizes.count - 1)), sizes.map(\.height).max() ?? 0)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 1600
        let measured = rows(subviews, width: width).map { extent($0, subviews) }
        return CGSize(width: measured.map(\.width).max() ?? 0, height: measured.reduce(0) { $0 + $1.height } + lineSpacing * CGFloat(max(0, measured.count - 1)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width) {
            let line = extent(row, subviews)
            var x = alignment == .leading ? bounds.minX : alignment == .trailing ? bounds.maxX - line.width : bounds.midX - line.width / 2
            for index in row {
                let size = subviews[index].sizeThatFits(.unspecified)
                subviews[index].place(at: CGPoint(x: x, y: y + (line.height - size.height) / 2), proposal: .unspecified)
                x += size.width + spacing
            }
            y += line.height + lineSpacing
        }
    }
}

struct LyricsStyleResolved {
    let font: String
    let sung: Color
    let unsung: Color
    let effect: String
    let backdrop: Bool

    init(_ style: LyricsStyle?) {
        font = style?.font ?? "sans"
        sung = Color(hex: style?.sung_color, fallback: Color(hex: "#ffd23f", fallback: .yellow))
        unsung = Color(hex: style?.unsung_color, fallback: .white)
        effect = style?.effect ?? "outline"
        backdrop = style?.backdrop ?? true
    }

    private init(_ base: LyricsStyleResolved, sung: Color, unsung: Color) {
        font = base.font
        self.sung = sung
        self.unsung = unsung
        effect = base.effect
        backdrop = base.backdrop
    }

    /// A duet line is sung in its own pair of colors; the rest of the look stays.
    func forVoice(_ voice: String?) -> LyricsStyleResolved {
        voice == "duet"
            ? LyricsStyleResolved(self, sung: Color(red: 1, green: 0.435, blue: 0.71), unsung: Color(red: 1, green: 0.84, blue: 0.92))
            : self
    }

    func font(size: CGFloat) -> Font {
        switch font {
        case "rounded": .system(size: size, weight: .bold, design: .rounded)
        case "serif": .system(size: size, weight: .bold, design: .serif)
        case "mono": .system(size: size, weight: .bold, design: .monospaced)
        case "condensed": .system(size: size, weight: .heavy).width(.condensed)
        case "handwriting": .custom("Noteworthy-Bold", size: size)
        default: .system(size: size, weight: .bold)
        }
    }
}

/// What goes behind a word: its outline, glow or shadow. Kept as an image, since blurs are too slow to redo on
/// every frame; the word itself is drawn over it.
private struct WordEffect: View, Equatable {
    let text: String
    let size: CGFloat
    let font: Font
    let effect: String
    let glow: Color

    var body: some View {
        let word = Text(text).font(font)
        switch effect {
        case "outline":
            let d = max(1.5, size * 0.045)
            ZStack {
                ForEach(0..<12, id: \.self) { i in
                    let angle = Double(i) * .pi / 6
                    word.offset(x: d * cos(angle), y: d * sin(angle))
                }
            }
            .foregroundStyle(.black)
            .padding(d * 2).drawingGroup().padding(-d * 2)
        case "glow":
            ZStack {
                word.foregroundStyle(.black.opacity(0.6)).blur(radius: 2).offset(y: 3)
                word.foregroundStyle(glow.opacity(0.7)).blur(radius: size * 0.55)
                word.foregroundStyle(glow).blur(radius: size * 0.24)
            }
            .modifier(SoftImage(margin: size * 1.6))
        case "shadow":
            word.foregroundStyle(.black.opacity(0.85)).blur(radius: size * 0.05).offset(y: size * 0.06)
                .modifier(SoftImage(margin: size * 0.4))
        default:
            EmptyView()
        }
    }
}

/// A blur looks the same at half the resolution and costs a quarter. The margin keeps it from being cut at the text's edges.
private struct SoftImage: ViewModifier {
    let margin: CGFloat

    func body(content: Content) -> some View {
        content.padding(margin).drawingGroup().environment(\.displayScale, 1).padding(-margin)
    }
}

private struct KaraokeWord: View {
    let text: String
    let progress: Double
    let size: CGFloat
    let style: LyricsStyleResolved

    var body: some View {
        let font = style.font(size: size)
        let word = Text(text).font(font)
        ZStack(alignment: .leading) {
            if progress < 1 { word.foregroundStyle(style.unsung.opacity(0.5)) }
            if progress >= 1 {
                word.foregroundStyle(style.sung)
            } else if progress > 0 {
                word.foregroundStyle(style.sung)
                    .mask(alignment: .leading) {
                        GeometryReader { proxy in
                            Rectangle().frame(width: proxy.size.width * progress)
                        }
                    }
            }
        }
        .background {
            WordEffect(text: text, size: size, font: font, effect: style.effect, glow: style.sung).equatable()
                .fixedSize()
                .opacity(0.5 + 0.5 * progress)
        }
    }
}

private extension Segment {
    var hasReading: Bool { words.contains { !($0.reading ?? "").isEmpty } }
}

private struct LyricLine: View {
    /// Size of the reading next to the word below it.
    static let readingScale: CGFloat = 0.5

    let segment: Segment
    let position: Double
    let sing: Bool
    let size: CGFloat
    let style: LyricsStyleResolved
    let alignment: HorizontalAlignment
    var showReading = false

    var body: some View {
        let words = segment.words.isEmpty ? [Word(word: segment.text, start: segment.start, end: segment.end)] : segment.words
        let style = self.style.forVoice(segment.voice)
        FlowLayout(spacing: size * 0.28, lineSpacing: size * 0.15, alignment: alignment) {
            ForEach(Array(words.enumerated()), id: \.offset) { _, word in
                let progress = sing ? wordProgress(word) : 0
                VStack(spacing: 0) {
                    // A word without a reading keeps the space, so the line stays level.
                    if showReading { KaraokeWord(text: word.reading ?? " ", progress: progress, size: size * Self.readingScale, style: style) }
                    KaraokeWord(text: word.word, progress: progress, size: size, style: style)
                }
            }
        }
    }

    private func wordProgress(_ word: Word) -> Double {
        let start = word.start - 0.25
        let end = max(word.end - 0.25, start + 0.05)
        return min(1, max(0, (position - start) / (end - start)))
    }
}

struct LyricsStage: View {
    @ObservedObject var host: Host
    private var config: WebConfig { host.config }

    private let lead = 0.15
    private let linger = 0.5
    private let gapThreshold = 3.5
    private let countdown = 3.0
    private let nextScale: CGFloat = 0.72

    /// The web's lyrics scale, kept within what fits a TV row.
    private var scale: CGFloat { CGFloat(min(1.5, max(0.6, config.lyrics_scale ?? 1))) }
    private var topSlot: CGFloat { 140 * scale }
    private var rise: CGFloat { 145 * scale }

    private func currentIndex(_ segments: [Segment], at position: Double) -> Int {
        for i in segments.indices {
            if position >= segments[i].end + linger {
                let next = i + 1
                if next < segments.count, segments[next].start - segments[i].end < gapThreshold, position < segments[next].start - lead { return i }
                continue
            }
            let next = i + 1
            if next < segments.count, position >= segments[next].start - lead { return next }
            return i
        }
        return max(0, segments.count - 1)
    }

    /// Backing vocals sing over the lead, so they get a line of their own instead of a place in the sequence.
    private func isBacking(_ segment: Segment) -> Bool {
        if segment.voice == "backing" { return true }
        let text = segment.text.trimmingCharacters(in: .whitespaces)
        guard let first = text.first, let last = text.last else { return false }
        return "([".contains(first) && ")]".contains(last)
    }

    var body: some View {
        let everything = host.transcript?.segments ?? []
        let segments = everything.filter { !isBacking($0) }
        let backing = everything.filter { isBacking($0) }
        let vertical = config.lyrics_vertical_position ?? "bottom"
        VStack(spacing: 0) {
            if vertical != "top" { Spacer(minLength: 0) }
            if segments.isEmpty {
                Text("Sem letra sincronizada para esta música").font(.system(size: 36)).foregroundStyle(.white.opacity(0.7))
            } else {
                // Only the lyrics follow the song on every frame; the rest of the screen stays still.
                TimelineView(.animation) { _ in rolling(segments, backing: backing, at: host.livePosition) }
            }
            if vertical == "center" { Spacer(minLength: 0) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.bottom, vertical == "bottom" ? 70 : 0)
    }

    /// Long lines shrink to stay on one row instead of wrapping outside the panel.
    private func fittedSize(_ segment: Segment, reading: Bool) -> CGFloat {
        var width = CGFloat(max(1, segment.text.count)) * 0.56
        if reading {
            // These scripts are as wide as they are tall, and a short word can be narrower than its reading.
            width = segment.words.reduce(0) { total, word in
                let own = CGFloat(word.word.count) * (word.reading == nil ? 0.56 : 1)
                return total + 0.28 + max(own, CGFloat(word.reading?.count ?? 0) * 0.6 * LyricLine.readingScale)
            }
        }
        return min(64 * scale, max(38 * min(scale, 1), 1120 / width))
    }

    private func rolling(_ segments: [Segment], backing: [Segment], at position: Double) -> some View {
        let style = LyricsStyleResolved(config.lyrics_style)
        let alignment: HorizontalAlignment = config.lyrics_horizontal_position == "left" ? .leading : config.lyrics_horizontal_position == "right" ? .trailing : .center
        let index = currentIndex(segments, at: position)
        let visible = [index, index + 1].filter { $0 < segments.count }
        let first = segments[index]
        let until = first.start - position
        let gapBefore = index == 0 ? first.start : first.start - segments[index - 1].end
        let counting = gapBefore >= gapThreshold && until > 0 && until <= countdown

        return ZStack(alignment: .top) {
            ForEach(visible, id: \.self) { i in
                let isTop = i == index
                let reading = config.lyrics_romanization_mode != "disabled" && segments[i].hasReading
                LyricLine(segment: segments[i], position: position, sing: isTop, size: fittedSize(segments[i], reading: reading), style: style, alignment: alignment, showReading: reading)
                    .frame(maxWidth: .infinity, minHeight: topSlot, maxHeight: topSlot, alignment: isTop ? .bottom : .top)
                    .scaleEffect(isTop ? 1 : nextScale, anchor: .top)
                    .offset(y: isTop ? 0 : rise)
                    .opacity(isTop ? 1 : 0.85)
            }
        }
        .frame(height: topSlot + rise * nextScale, alignment: .top)
        .padding(.horizontal, 48)
        .padding(.vertical, 20)
        .frame(maxWidth: 1300)
        .background(style.backdrop ? AnyShapeStyle(Color.black.opacity(0.4)) : AnyShapeStyle(Color.clear), in: RoundedRectangle(cornerRadius: 32))
        .overlay(alignment: .topLeading) {
            if counting {
                Text("\(Int(until.rounded(.up)))")
                    .font(.system(size: 54, weight: .bold, design: .rounded))
                    .foregroundStyle(.white)
                    .frame(width: 90, height: 90)
                    .background(Circle().fill(.black.opacity(0.5)))
                    .offset(x: 12, y: -110)
            }
        }
        .overlay(alignment: .top) {
            if let line = backing.first(where: { position >= $0.start - lead && position <= $0.end + linger }) {
                LyricLine(segment: line, position: position, sing: true, size: 34 * min(scale, 1.2), style: style, alignment: alignment)
                    .italic()
                    .opacity(0.9)
                    .padding(.horizontal, 24)
                    .offset(y: -56 * scale)
            }
        }
    }
}

// MARK: Player

struct PlayerView: View {
    @ObservedObject var host: Host
    @FocusState private var focused: Bool

    var body: some View {
        ZStack {
            BackgroundView(host: host)
            if let upNext = host.upNext {
                UpNextView(host: host, upNext: upNext)
            } else {
                // Starts below the song info and the QR code, so the two never share the same space.
                LyricsStage(host: host)
                    .padding(.top, 300)
            }
            VStack {
                HStack(alignment: .top) {
                    InfoPanel(host: host)
                    Spacer()
                }
                Spacer()
                HStack(alignment: .bottom) {
                    if let notice = host.notice { Text(notice).font(.callout).foregroundStyle(.orange) }
                    Spacer()
                    SessionQR(host: host, compact: true)
                }
            }
            .padding(.horizontal, 60)
            .padding(.vertical, 40)
        }
        .focusable()
        .focused($focused)
        .focusEffectDisabled()
        .onAppear { focused = true }
        .onPlayPauseCommand { host.toggle() }
        .onExitCommand { host.menuVisible = true }
    }
}