import SwiftUI

enum Theme {
    static let accent = Color(red: 1.0, green: 0.56, blue: 0.20)
    static let ink = Color(red: 0.04, green: 0.05, blue: 0.10)
    static let night = Color(red: 0.10, green: 0.08, blue: 0.19)
}

/// The app's resting background: a deep gradient with the soft nebula drifting behind it.
struct AppBackground: View {
    var body: some View {
        ZStack {
            LinearGradient(colors: [Theme.ink, Theme.night], startPoint: .top, endPoint: .bottom)
            ShaderBackground(name: "nebula").opacity(0.5)
        }
        .ignoresSafeArea()
    }
}

extension View {
    /// Liquid Glass where the system has it (tvOS 26+); a plain translucent material before that.
    @ViewBuilder
    func liquidGlass<S: Shape>(tint: Color? = nil, in shape: S) -> some View {
        if #available(tvOS 26.0, *) {
            glassEffect(tint.map { Glass.regular.tint($0) } ?? Glass.regular, in: shape)
        } else {
            background(shape.fill(.ultraThinMaterial))
        }
    }
}

/// Lets neighbouring glass shapes blend and morph as one surface.
struct GlassGroup<Content: View>: View {
    let spacing: CGFloat
    @ViewBuilder let content: Content

    var body: some View {
        if #available(tvOS 26.0, *) {
            GlassEffectContainer(spacing: spacing) { content }
        } else {
            content
        }
    }
}

/// One entry of the top bar. The focus highlight is drawn here, not by the system, so nothing is drawn
/// around the bar: a tab sits flat inside the glass capsule, a round button is a glass disc of its own.
struct NavItem: View {
    let icon: String
    var title: String?
    let selected: Bool
    var round = false
    @Environment(\.isFocused) private var focused

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon).font(.system(size: 30, weight: .semibold))
            if let title { Text(title).font(.system(size: 30, weight: .semibold)) }
        }
        .padding(.horizontal, round ? 22 : 30)
        .padding(.vertical, 16)
        .foregroundStyle(selected ? Color.black.opacity(0.85) : Color.white)
        .background(fill)
        .modifier(RoundGlass(round: round))
        .scaleEffect(focused ? 1.08 : 1)
        .animation(.easeOut(duration: 0.18), value: focused)
        .animation(.easeOut(duration: 0.22), value: selected)
    }

    private var fill: some View {
        Capsule().fill(selected ? Theme.accent : Color.white.opacity(focused ? 0.28 : 0))
    }
}

private struct RoundGlass: ViewModifier {
    let round: Bool

    func body(content: Content) -> some View {
        if round { content.liquidGlass(in: Capsule()) } else { content }
    }
}

struct NavButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.8 : 1)
    }
}

struct NavButton: View {
    let icon: String
    var title: String?
    let selected: Bool
    var round = false
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) { NavItem(icon: icon, title: title, selected: selected, round: round) }
            .buttonStyle(NavButtonStyle())
            .focusEffectDisabled()
            .accessibilityLabel(label)
    }
}

/// Short confirmation that fades in over the content.
struct Toast: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 28, weight: .semibold))
            .padding(.horizontal, 32)
            .padding(.vertical, 18)
            .liquidGlass(tint: Theme.accent.opacity(0.55), in: Capsule())
            .shadow(color: .black.opacity(0.4), radius: 12, y: 6)
            .transition(.move(edge: .top).combined(with: .opacity))
    }
}

/// QR to join the session; small, with at most a line of text, kept in the lower right corner.
struct SessionQR: View {
    @ObservedObject var host: Host
    var compact = false

    var body: some View {
        if let url = host.remote?.url {
            HStack(spacing: 18) {
                if !compact {
                    VStack(alignment: .trailing, spacing: 4) {
                        Text("Peça pelo celular").font(.system(size: 22, weight: .semibold))
                        if let code = host.remote?.invite {
                            Text(code).font(.system(size: 28, weight: .bold, design: .monospaced)).foregroundStyle(Theme.accent)
                        }
                    }
                }
                QRCodeView(text: url).frame(width: compact ? 140 : 130, height: compact ? 140 : 130)
            }
            .padding(compact ? 0 : 16)
            .modifier(QRPanel(compact: compact))
            .foregroundStyle(.white)
        }
    }
}

private struct QRPanel: ViewModifier {
    let compact: Bool

    func body(content: Content) -> some View {
        if compact {
            content
        } else {
            content.liquidGlass(in: RoundedRectangle(cornerRadius: 26))
        }
    }
}
