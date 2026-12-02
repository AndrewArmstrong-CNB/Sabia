import SwiftUI

@MainActor
final class Session: ObservableObject {
    enum Phase { case setup, connecting, ready(Host), failed(String), code(Credentials, ServerClient, String) }

    @Published var phase: Phase = .setup
    private var client: ServerClient?

    func boot() {
        if let saved = Vault.load() { connect(saved) } else { phase = .setup }
    }

    func connect(_ credentials: Credentials, code: (challenge: String, code: String)? = nil) {
        if let name = credentials.tvName { TvIdentity.name = name }
        phase = .connecting
        Task {
            do {
                let client = try ServerClient(credentials: credentials)
                if let challenge = try await client.signIn(totp: code) {
                    phase = .code(credentials, client, challenge)
                    return
                }
                try await finish(client, credentials)
            } catch {
                phase = .failed(error.localizedDescription)
            }
        }
    }

    func submit(code text: String, credentials: Credentials, client: ServerClient, challenge: String) {
        phase = .connecting
        Task {
            do {
                _ = try await client.signIn(totp: (challenge, text))
                try await finish(client, credentials)
            } catch {
                phase = .failed(error.localizedDescription)
            }
        }
    }

    private func finish(_ client: ServerClient, _ credentials: Credentials) async throws {
        try await client.heartbeat()
        _ = try await client.invoke("load_playback_queue")
        Vault.save(credentials)
        self.client = client
        let host = Host(client: client)
        host.start()
        phase = .ready(host)
    }

    func disconnect() {
        if case .ready(let host) = phase { host.stop() }
        Vault.clear()
        phase = .setup
    }
}

struct RootView: View {
    @StateObject private var session = Session()

    private var isReady: Bool {
        if case .ready = session.phase { return true }
        return false
    }

    var body: some View {
        ZStack {
            if !isReady { AppBackground() }
            switch session.phase {
            case .setup: SetupView(session: session)
            case .connecting: ProgressView("Conectando…")
            case .failed(let message):
                VStack(spacing: 32) {
                    Text(message).font(.title3)
                    Button("Configurar de novo") { session.disconnect() }
                }
            case .code(let credentials, let client, let challenge):
                CodeView { session.submit(code: $0, credentials: credentials, client: client, challenge: challenge) }
            case .ready(let host): AppShell(host: host, session: session)
            }
        }
        .task { session.boot() }
        // Nobody touches the remote while a song plays; the screensaver must not take the screen.
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
    }
}

struct CodeView: View {
    let submit: (String) -> Void
    @State private var code = ""

    var body: some View {
        VStack(spacing: 32) {
            Text("Código de verificação em duas etapas").font(.title2)
            TextField("123456", text: $code).keyboardType(.numberPad).frame(width: 400)
            Button("Entrar") { submit(code) }.disabled(code.isEmpty)
        }
    }
}

struct SetupView: View {
    @ObservedObject var session: Session
    @StateObject private var pairing = PairingServer()
    @State private var manual = false
    @State private var server = ""
    @State private var username = ""
    @State private var password = ""
    @State private var tvName = TvIdentity.name

    var body: some View {
        VStack(spacing: 40) {
            Text("Sabiá").font(.system(size: 80, weight: .heavy, design: .rounded)).foregroundStyle(Theme.accent)
            Text("Conectar a um servidor").font(.system(size: 40, weight: .semibold))
            if manual {
                VStack(spacing: 24) {
                    TextField("Endereço do servidor (ex.: 192.168.0.10:3000)", text: $server).textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Usuário (se houver login)", text: $username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Senha", text: $password)
                    TextField("Nome desta TV (aparece no web)", text: $tvName)
                    HStack(spacing: 32) {
                        Button("Voltar") { manual = false }
                        Button("Conectar") { session.connect(Credentials(server: server, username: username, password: password, tvName: tvName)) }.disabled(server.isEmpty)
                    }
                }
                .frame(maxWidth: 900)
            } else {
                if let url = pairing.url {
                    HStack(spacing: 60) {
                        QRCodeView(text: url).frame(width: 360, height: 360)
                        Text("Escaneie com o celular, na mesma rede, e informe o servidor, o usuário e a senha.").font(.title3).frame(maxWidth: 560, alignment: .leading)
                    }
                } else {
                    Text(pairing.failure ?? "Preparando…").font(.title3)
                }
                Button("Digitar manualmente") { manual = true }
            }
        }
        .padding(80)
        .task {
            pairing.start { credentials in
                pairing.stop()
                session.connect(credentials)
            }
        }
        .onDisappear { pairing.stop() }
    }
}
