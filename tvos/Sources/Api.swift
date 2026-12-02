import Foundation
import Security

struct Credentials: Codable, Equatable {
    var server: String
    var username: String
    var password: String
    var tvName: String?
}

/// Who this Apple TV is to the server: a stable id for its own session and a name the web shows.
enum TvIdentity {
    private static let idKey = "sabia.tv.id"
    private static let nameKey = "sabia.tv.name"

    static var id: String {
        if let saved = UserDefaults.standard.string(forKey: idKey) { return saved }
        let created = UUID().uuidString
        UserDefaults.standard.set(created, forKey: idKey)
        return created
    }

    static var name: String {
        get { UserDefaults.standard.string(forKey: nameKey) ?? "Apple TV" }
        set {
            let trimmed = newValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { UserDefaults.standard.set(trimmed, forKey: nameKey) }
        }
    }
}

enum Vault {
    private static let account = "sabia-server"

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "br.com.armstrongit.sabia.tv", kSecAttrAccount as String: account]
    }

    static func load() -> Credentials? {
        var request = query
        request[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: data)
    }

    static func save(_ credentials: Credentials) {
        clear()
        guard let data = try? JSONEncoder().encode(credentials) else { return }
        var request = query
        request[kSecValueData as String] = data
        SecItemAdd(request as CFDictionary, nil)
    }

    static func clear() {
        SecItemDelete(query as CFDictionary)
    }
}

struct ApiError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

/// Talks to the Sabiá server like the web client does: JSON commands over
/// `/api/cmd/<name>` plus one `/ws` socket for events. The server refuses
/// state-changing requests and WebSocket upgrades without a matching `Origin`.
final class ServerClient: @unchecked Sendable {
    let credentials: Credentials
    let base: URL
    private let session: URLSession
    private var listeners: [UUID: AsyncStream<ServerEvent>.Continuation] = [:]
    private let lock = NSLock()
    private var socketTask: Task<Void, Never>?
    private var sessionCookie: String?
    private var nowPlaying: String?

    init(credentials: Credentials) throws {
        guard let base = ServerClient.normalize(credentials.server) else { throw ApiError(message: "URL do servidor inválida") }
        self.credentials = credentials
        self.base = base
        let configuration = URLSessionConfiguration.default
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        session = URLSession(configuration: configuration)
    }

    static func normalize(_ text: String) -> URL? {
        var value = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !value.contains("://") { value = "http://" + value }
        guard var parts = URLComponents(string: value), parts.host?.isEmpty == false, parts.scheme == "http" || parts.scheme == "https" else { return nil }
        parts.path = ""
        parts.query = nil
        return parts.url
    }

    private var origin: String {
        var text = "\(base.scheme ?? "http")://\(base.host ?? "")"
        if let port = base.port { text += ":\(port)" }
        return text
    }

    private func store(cookie: String) {
        lock.lock()
        sessionCookie = cookie
        lock.unlock()
    }

    private var cookieHeader: String? {
        lock.lock()
        defer { lock.unlock() }
        return sessionCookie
    }

    private func request(_ path: String, method: String = "GET", body: Data? = nil) -> URLRequest {
        var request = URLRequest(url: URL(string: path, relativeTo: base)!.absoluteURL)
        request.httpMethod = method
        request.setValue(origin, forHTTPHeaderField: "Origin")
        request.setValue(TvIdentity.id, forHTTPHeaderField: "X-Sabia-Tv")
        if let cookie = cookieHeader { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
        if let body {
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw ApiError(message: "Resposta inválida do servidor") }
        return (data, http)
    }

    private func errorText(_ data: Data, _ status: Int) -> String {
        if let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let message = object["error"] as? String { return message }
        return String(data: data, encoding: .utf8).flatMap { $0.isEmpty ? nil : $0 } ?? "HTTP \(status)"
    }

    /// Signs in when the server asks for it. Returns a challenge when a second factor is needed.
    func signIn(totp: (challenge: String, code: String)? = nil) async throws -> String? {
        let (statusData, _) = try await send(request("/api/auth/status"))
        let status = try JSONSerialization.jsonObject(with: statusData) as? [String: Any]
        guard status?["enabled"] as? Bool == true else { return nil }
        let (path, payload): (String, [String: String]) = totp.map { ("/api/auth/login/totp", ["challenge": $0.challenge, "code": $0.code]) }
            ?? ("/api/auth/login", ["username": credentials.username, "password": credentials.password])
        let (data, http) = try await send(request(path, method: "POST", body: JSONSerialization.data(withJSONObject: payload)))
        guard http.statusCode == 200 else { throw ApiError(message: errorText(data, http.statusCode)) }
        let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let cookies = HTTPCookie.cookies(withResponseHeaderFields: http.allHeaderFields as? [String: String] ?? [:], for: base)
        if let cookie = cookies.first(where: { $0.name == "sabia_session" }) {
            store(cookie: "\(cookie.name)=\(cookie.value)")
        }
        if object?["status"] as? String == "mfa" {
            guard object?["totp"] as? Bool == true, let challenge = object?["challenge"] as? String else {
                throw ApiError(message: "Esta conta só aceita passkey, que a Apple TV não suporta")
            }
            return challenge
        }
        return nil
    }

    private func store(nowPlaying text: String?) {
        lock.lock()
        nowPlaying = text
        lock.unlock()
    }

    private var currentNowPlaying: String? {
        lock.lock()
        defer { lock.unlock() }
        return nowPlaying
    }

    /// Tells the server this TV is open, under its own session, and what it is playing.
    func heartbeat(nowPlaying text: String? = nil, update: Bool = false) async throws {
        if update { store(nowPlaying: text) }
        var body: [String: Any] = ["id": TvIdentity.id, "name": TvIdentity.name]
        if let playing = currentNowPlaying { body["nowPlaying"] = playing }
        let (data, http) = try await send(request("/api/tv/heartbeat", method: "POST", body: JSONSerialization.data(withJSONObject: body)))
        guard (200..<300).contains(http.statusCode) else { throw ApiError(message: errorText(data, http.statusCode)) }
    }

    @discardableResult
    func invoke(_ name: String, _ args: [String: Any] = [:], retried: Bool = false) async throws -> Data {
        let body = try JSONSerialization.data(withJSONObject: args)
        let (data, http) = try await send(request("/api/cmd/\(name)", method: "POST", body: body))
        if http.statusCode == 401, !retried {
            _ = try await signIn()
            try? await heartbeat()
            return try await invoke(name, args, retried: true)
        }
        if http.statusCode == 404, !retried, String(data: data, encoding: .utf8)?.contains("unknown tv session") == true {
            try await heartbeat()
            return try await invoke(name, args, retried: true)
        }
        guard (200..<300).contains(http.statusCode) else { throw ApiError(message: errorText(data, http.statusCode)) }
        return data
    }

    func call<T: Decodable>(_ name: String, _ args: [String: Any] = [:], as type: T.Type = T.self) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await invoke(name, args))
    }

    func remoteInfo() async throws -> RemoteInfo {
        let (data, http) = try await send(request("/api/remote"))
        guard http.statusCode == 200 else { throw ApiError(message: errorText(data, http.statusCode)) }
        return try JSONDecoder().decode(RemoteInfo.self, from: data)
    }

    func assetURL(_ path: String) -> URL {
        var parts = URLComponents(url: base.appendingPathComponent("api/asset"), resolvingAgainstBaseURL: false)!
        parts.queryItems = [URLQueryItem(name: "path", value: path)]
        return parts.url!
    }

    func imageData(_ path: String) async throws -> Data {
        let (data, http) = try await send(request(assetURL(path).absoluteString))
        guard http.statusCode == 200 else { throw ApiError(message: "Imagem indisponível") }
        return data
    }

    func download(_ path: String) async throws -> URL {
        let (file, response) = try await session.download(for: request(assetURL(path).absoluteString))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw ApiError(message: "Não foi possível baixar o áudio") }
        let name = (path as NSString).lastPathComponent
        let target = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + name)
        try FileManager.default.moveItem(at: file, to: target)
        return target
    }

    func events() -> AsyncStream<ServerEvent> {
        let id = UUID()
        return AsyncStream { continuation in
            lock.lock()
            listeners[id] = continuation
            lock.unlock()
            continuation.onTermination = { [weak self] _ in
                self?.lock.lock()
                self?.listeners[id] = nil
                self?.lock.unlock()
            }
        }
    }

    private func publish(_ event: ServerEvent) {
        lock.lock()
        let all = Array(listeners.values)
        lock.unlock()
        all.forEach { $0.yield(event) }
    }

    func connect() {
        socketTask?.cancel()
        socketTask = Task { [weak self] in
            while !Task.isCancelled, let self {
                await self.pump()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    func disconnect() {
        socketTask?.cancel()
        socketTask = nil
    }

    private func pump() async {
        guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { return }
        parts.scheme = base.scheme == "https" ? "wss" : "ws"
        parts.path = "/ws"
        parts.queryItems = [URLQueryItem(name: "tv", value: TvIdentity.id)]
        try? await heartbeat()
        guard let url = parts.url else { return }
        var request = URLRequest(url: url)
        request.setValue(origin, forHTTPHeaderField: "Origin")
        if let cookie = cookieHeader { request.setValue(cookie, forHTTPHeaderField: "Cookie") }
        let socket = session.webSocketTask(with: request)
        socket.resume()
        defer { socket.cancel(with: .goingAway, reason: nil) }
        while !Task.isCancelled {
            guard let message = try? await socket.receive() else { return }
            let text: String? = switch message {
            case .string(let value): value
            case .data(let data): String(data: data, encoding: .utf8)
            @unknown default: nil
            }
            guard let data = text?.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let type = object["type"] as? String else { continue }
            let payload = (try? JSONSerialization.data(withJSONObject: object["payload"] ?? NSNull(), options: .fragmentsAllowed)) ?? Data()
            publish(ServerEvent(type: type, payload: payload))
        }
    }
}
