import SwiftUI

enum Screen: Hashable {
    case home, search, playing, queue, settings
}

/// Home screen of the app: a top bar (Início at the left, Buscar · Tocando · Fila in the middle, a gear at
/// the right) over the screen it selects. A song in progress takes the whole display instead.
struct AppShell: View {
    @ObservedObject var host: Host
    let session: Session
    @State private var screen: Screen = .home

    private var showsPlayer: Bool { (host.current != nil || host.upNext != nil) && !host.menuVisible }

    var body: some View {
        ZStack {
            if showsPlayer {
                PlayerView(host: host)
                    .transition(.opacity.combined(with: .scale(scale: 1.08)))
            } else {
                shell
                    .transition(.opacity.combined(with: .scale(scale: 0.94)))
            }
        }
        .animation(.easeInOut(duration: 0.45), value: showsPlayer)
        .background(Color.black.ignoresSafeArea())
    }

    private var shell: some View {
        ZStack {
            AppBackground()
            VStack(spacing: 0) {
                NavBar(screen: $screen, karaokeOn: host.current != nil || host.upNext != nil) { host.menuVisible = false }
                content.frame(maxWidth: .infinity, maxHeight: .infinity)
                Footer(host: host, screen: screen)
            }
            if let text = host.toast {
                VStack {
                    Toast(text: text)
                    Spacer()
                }
                .padding(.top, 150)
            }
        }
        .animation(.easeOut(duration: 0.25), value: host.toast)
        .onChange(of: host.menuVisible) { visible in
            if visible { screen = .home }
        }
        .onExitCommand { if screen != .home { screen = .home } }
    }

    @ViewBuilder
    private var content: some View {
        switch screen {
        case .home: HomeScreen(host: host)
        case .search: SearchScreen(host: host)
        case .playing: NowPlayingScreen(host: host)
        case .queue: QueueScreen(host: host)
        case .settings: SettingsScreen(host: host, session: session)
        }
    }
}

/// Keeps the QR code in the lower right, out of the way of the lists above it.
struct Footer: View {
    @ObservedObject var host: Host
    let screen: Screen

    private var hint: String? {
        switch screen {
        case .home, .search: "Selecione uma música para tocar agora ou colocar na fila"
        case .queue: host.queue.isEmpty ? nil : "Selecione uma música para subir ou remover"
        default: nil
        }
    }

    var body: some View {
        HStack(alignment: .center) {
            if let hint { Text(hint).font(.system(size: 24)).foregroundStyle(.secondary) }
            Spacer()
            SessionQR(host: host)
        }
        .padding(.horizontal, 80)
        .padding(.vertical, 14)
    }
}

struct NavBar: View {
    @Binding var screen: Screen
    /// A song is playing or about to: Tocando then leads straight back to the karaoke.
    let karaokeOn: Bool
    let resumeKaraoke: () -> Void

    var body: some View {
        GlassGroup(spacing: 60) {
            HStack {
                NavButton(icon: "house.fill", selected: screen == .home, round: true, label: "Início") { screen = .home }
                Spacer()
                NavButton(icon: "gearshape.fill", selected: screen == .settings, round: true, label: "Configurações") { screen = .settings }
            }
            .overlay {
                HStack(spacing: 6) {
                    NavButton(icon: "magnifyingglass", title: "Buscar", selected: screen == .search, label: "Buscar") { screen = .search }
                    NavButton(icon: "mic.fill", title: "Tocando", selected: screen == .playing, label: "Tocando") {
                        if karaokeOn { resumeKaraoke() } else { screen = .playing }
                    }
                    NavButton(icon: "list.number", title: "Fila", selected: screen == .queue, label: "Fila") { screen = .queue }
                }
                .padding(6)
                .liquidGlass(in: Capsule())
            }
        }
        .padding(.horizontal, 80)
        .padding(.top, 40)
        .padding(.bottom, 24)
        .focusSection()
    }
}

/// Tocando with nothing on: the karaoke itself fills the screen as soon as a song starts.
struct NowPlayingScreen: View {
    @ObservedObject var host: Host

    var body: some View {
        VStack(spacing: 30) {
            Image(systemName: "mic.fill").font(.system(size: 90)).foregroundStyle(Theme.accent)
            Text("Nada tocando agora").font(.system(size: 48, weight: .bold))
            Text(host.queue.isEmpty ? "Escolha uma música em Início ou Buscar." : "Há \(host.queue.count) na fila.")
                .font(.system(size: 28)).foregroundStyle(.secondary)
            if !host.queue.isEmpty {
                Button("Tocar a fila") { host.playNext() }.buttonStyle(.borderedProminent).tint(Theme.accent)
            }
        }
        .multilineTextAlignment(.center)
    }
}

struct SettingsScreen: View {
    @ObservedObject var host: Host
    let session: Session
    @State private var name = TvIdentity.name
    @State private var syncing = false

    var body: some View {
        VStack(alignment: .leading, spacing: 34) {
            Text("Configurações").font(.system(size: 54, weight: .bold))
            VStack(alignment: .leading, spacing: 8) {
                Text("Servidor").font(.system(size: 24)).foregroundStyle(.secondary)
                Text(host.client.base.absoluteString).font(.system(size: 32, weight: .semibold))
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("Nome desta TV").font(.system(size: 24)).foregroundStyle(.secondary)
                TextField("Nome desta TV", text: $name).onSubmit { host.rename(name) }.frame(maxWidth: 700)
                Text("Aparece no web, na lista de sessões da Apple TV.").font(.system(size: 22)).foregroundStyle(.secondary)
            }
            Button("Sincronizar o som com o iPhone") {
                host.pause()
                syncing = true
            }
            Button("Desconectar e configurar de novo", role: .destructive) { session.disconnect() }
        }
        .fullScreenCover(isPresented: $syncing) { AudioSyncScreen() }
        .padding(.horizontal, 120)
        .padding(.top, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        // The gear that opens this is at the far right; without the section, down finds nothing below it.
        .focusSection()
    }
}
