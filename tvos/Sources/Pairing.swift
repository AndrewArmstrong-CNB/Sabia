import CoreImage.CIFilterBuiltins
import Foundation
import Network
import SwiftUI

/// One-time setup page served on the local network. The phone scans the QR
/// code, fills in server, user and password, and posts them back to the TV.
@MainActor
final class PairingServer: ObservableObject {
    @Published var url: String?
    @Published var failure: String?

    private var listener: NWListener?
    private let token = (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    private var onCredentials: ((Credentials) -> Void)?

    func start(onCredentials: @escaping (Credentials) -> Void) {
        self.onCredentials = onCredentials
        do {
            let listener = try NWListener(using: .tcp)
            listener.newConnectionHandler = { [weak self] connection in
                connection.start(queue: .main)
                Task { @MainActor in self?.serve(connection, received: Data()) }
            }
            listener.stateUpdateHandler = { [weak self, weak listener] state in
                Task { @MainActor in
                    switch state {
                    case .ready:
                        if let port = listener?.port?.rawValue, let host = Self.lanAddress() {
                            self?.url = "http://\(host):\(port)/?t=\(self?.token ?? "")"
                        } else {
                            self?.failure = "Sem endereço de rede. Use a digitação manual."
                        }
                    case .failed(let error): self?.failure = error.localizedDescription
                    default: break
                    }
                }
            }
            listener.start(queue: .main)
            self.listener = listener
        } catch {
            failure = error.localizedDescription
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
    }

    private func serve(_ connection: NWConnection, received: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, done, error in
            Task { @MainActor in
                guard let self else { return connection.cancel() }
                var buffer = received
                buffer.append(data ?? Data())
                if buffer.count > 16_384 || error != nil { return connection.cancel() }
                guard let request = Request(buffer) else {
                    return done ? connection.cancel() : self.serve(connection, received: buffer)
                }
                self.respond(request, on: connection)
            }
        }
    }

    private struct Request {
        let method: String
        let query: [String: String]
        let form: [String: String]

        init?(_ data: Data) {
            guard let text = String(data: data, encoding: .utf8), let split = text.range(of: "\r\n\r\n") else { return nil }
            let head = text[..<split.lowerBound]
            let body = String(text[split.upperBound...])
            let lines = head.components(separatedBy: "\r\n")
            let start = lines[0].split(separator: " ")
            guard start.count >= 2 else { return nil }
            let length = lines.dropFirst().compactMap { line -> Int? in
                let pair = line.split(separator: ":", maxSplits: 1)
                return pair.count == 2 && pair[0].lowercased() == "content-length" ? Int(pair[1].trimmingCharacters(in: .whitespaces)) : nil
            }.first ?? 0
            guard body.utf8.count >= length else { return nil }
            method = String(start[0])
            query = Self.pairs(String(start[1].split(separator: "?", maxSplits: 1).dropFirst().first ?? ""))
            form = Self.pairs(body)
        }

        static func pairs(_ text: String) -> [String: String] {
            Dictionary(text.split(separator: "&").compactMap { item in
                let pair = item.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                guard pair.count == 2 else { return nil }
                let decode = { (value: Substring) in value.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? "" }
                return (decode(pair[0]), decode(pair[1]))
            }, uniquingKeysWith: { first, _ in first })
        }
    }

    private func respond(_ request: Request, on connection: NWConnection) {
        guard request.query["t"] == token else { return reply(connection, 403, Self.page("Link inválido. Escaneie o QR code da TV novamente.")) }
        if request.method == "POST" {
            let server = request.form["server"] ?? ""
            guard ServerClient.normalize(server) != nil else { return reply(connection, 400, Self.page("URL do servidor inválida. Volte e confira.")) }
            let credentials = Credentials(server: server, username: request.form["username"] ?? "", password: request.form["password"] ?? "", tvName: request.form["tvname"])
            reply(connection, 200, Self.page("Pronto! Olhe para a TV."))
            onCredentials?(credentials)
            return
        }
        reply(connection, 200, Self.form(token, tvName: TvIdentity.name))
    }

    private func reply(_ connection: NWConnection, _ status: Int, _ html: String) {
        let body = Data(html.utf8)
        let head = "HTTP/1.1 \(status) OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.count)\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        connection.send(content: Data(head.utf8) + body, completion: .contentProcessed { _ in connection.cancel() })
    }

    private static func page(_ message: String) -> String {
        "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><body style='font:20px system-ui;padding:24px'><p>\(message)</p>"
    }

    private static func form(_ token: String, tvName: String) -> String {
        """
        <!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>
        <body style='font:18px system-ui;padding:24px;max-width:480px;margin:auto'>
        <h2>Conectar a Apple TV ao Sabiá</h2>
        <form method=post action='/?t=\(token)' style='display:grid;gap:14px'>
        <label>Endereço do servidor<input name=server placeholder='http://192.168.0.10:3000' autocapitalize=none required style='width:100%;font:inherit;padding:10px'></label>
        <label>Usuário (se o servidor pedir login)<input name=username autocapitalize=none style='width:100%;font:inherit;padding:10px'></label>
        <label>Senha<input name=password type=password style='width:100%;font:inherit;padding:10px'></label>
        <label>Nome desta TV (aparece no web)<input name=tvname value='\(escaped(tvName))' maxlength=40 style='width:100%;font:inherit;padding:10px'></label>
        <button style='font:inherit;padding:12px'>Conectar</button></form>
        """
    }

    private static func escaped(_ text: String) -> String {
        text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "'", with: "&#39;").replacingOccurrences(of: "\"", with: "&quot;")
    }

    private static func lanAddress() -> String? {
        var first: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&first) == 0 else { return nil }
        defer { freeifaddrs(first) }
        for pointer in sequence(first: first, next: { $0?.pointee.ifa_next }) {
            guard let interface = pointer?.pointee, interface.ifa_addr.pointee.sa_family == UInt8(AF_INET),
                  String(cString: interface.ifa_name).hasPrefix("en") else { continue }
            var host = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            getnameinfo(interface.ifa_addr, socklen_t(interface.ifa_addr.pointee.sa_len), &host, socklen_t(host.count), nil, 0, NI_NUMERICHOST)
            return String(cString: host)
        }
        return nil
    }
}

struct QRCodeView: View {
    let text: String

    var body: some View {
        Image(uiImage: Self.render(text))
            .interpolation(.none)
            .resizable()
            .scaledToFit()
            .padding(16)
            .background(Color.white)
            .cornerRadius(12)
            .accessibilityLabel("QR code")
    }

    private static func render(_ text: String) -> UIImage {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let image = filter.outputImage,
              let cg = CIContext().createCGImage(image, from: image.extent) else { return UIImage() }
        return UIImage(cgImage: cg)
    }
}
