import SwiftUI

extension Song: Identifiable { var id: String { file_hash } }

private struct SongPage: Codable {
    let processed: [Song]
    let count: Int
}

/// Pages through the server's analyzed songs; analyzed ones are the only ones that can be queued.
@MainActor
final class LibraryModel: ObservableObject {
    @Published var songs: [Song] = []
    @Published var total = 0
    @Published var loading = false

    private let client: ServerClient
    private var query = ""
    private var filter: (key: String, value: String)?
    private var generation = 0
    private let pageSize = 40

    init(client: ServerClient) { self.client = client }

    func reset(_ query: String, filter: (key: String, value: String)? = nil) {
        generation += 1
        self.query = query
        self.filter = filter
        songs = []
        total = 0
        loading = false
        let current = generation
        Task { await loadPage(current) }
    }

    func loadMoreIfNeeded(after song: Song) {
        guard !loading, songs.count < total, let index = songs.firstIndex(where: { $0.id == song.id }), index >= songs.count - 8 else { return }
        let current = generation
        Task { await loadPage(current) }
    }

    private func loadPage(_ current: Int) async {
        guard !loading else { return }
        loading = true
        var filters = ["status": "analyzed"]
        if let filter { filters[filter.key] = filter.value }
        let params: [String: Any] = [
            "search": query.isEmpty ? NSNull() : query, "filters": filters, "sort": NSNull(),
            "skip": songs.count, "take": pageSize,
        ]
        let page = try? await client.call("load_songs", ["params": params], as: SongPage.self)
        guard current == generation else { return }
        loading = false
        if let page {
            songs += page.processed
            total = page.count
        }
    }
}

/// Cover art that loads on demand and is shared through the host's cache.
struct ArtImage: View {
    @ObservedObject var host: Host
    let path: String?
    let size: CGFloat
    @State private var image: UIImage?

    var body: some View {
        ArtView(image: image, size: size)
            .task(id: path) { image = await host.loadArt(path) }
    }
}

struct SongCard: View {
    @ObservedObject var host: Host
    let song: Song
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                ArtImage(host: host, path: song.album_art_path, size: 250)
                Text(song.title).font(.system(size: 28, weight: .semibold)).lineLimit(1)
                Text(song.artist).font(.system(size: 22)).foregroundStyle(.secondary).lineLimit(1)
            }
            .frame(width: 250, alignment: .leading)
            .padding(.bottom, 6)
        }
        .buttonStyle(.card)
    }
}

extension View {
    /// Picking a song offers to play it now or queue it, for nobody in particular.
    func songDialog(host: Host, picked: Binding<Song?>) -> some View {
        confirmationDialog(
            picked.wrappedValue?.title ?? "", isPresented: Binding(get: { picked.wrappedValue != nil }, set: { if !$0 { picked.wrappedValue = nil } }),
            titleVisibility: .visible, presenting: picked.wrappedValue
        ) { song in
            Button("Tocar agora") { host.playNow(song) }
            Button("Adicionar à fila") { host.enqueue(song) }
            Button("Cancelar", role: .cancel) {}
        } message: { song in
            Text(song.artist)
        }
    }
}

/// The server's songs as a grid. Picking one offers to play it now or queue it, for nobody in particular.
struct SongBrowser: View {
    @ObservedObject var host: Host
    @StateObject private var model: LibraryModel
    let query: String
    let filter: (key: String, value: String)?
    @State private var picked: Song?

    init(host: Host, query: String, filter: (key: String, value: String)? = nil) {
        self.host = host
        self.query = query
        self.filter = filter
        _model = StateObject(wrappedValue: LibraryModel(client: host.client))
    }

    var body: some View {
        ScrollView {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 270, maximum: 330), spacing: 36)], spacing: 44) {
                ForEach(model.songs) { song in
                    SongCard(host: host, song: song) { picked = song }
                        .onAppear { model.loadMoreIfNeeded(after: song) }
                }
            }
            .padding(.horizontal, 80)
            .padding(.vertical, 30)
            if model.loading { ProgressView().padding(40) }
            if !model.loading && model.songs.isEmpty {
                Text(query.isEmpty ? "Nenhuma música analisada no servidor ainda." : "Nada encontrado para “\(query)”.")
                    .font(.system(size: 30)).foregroundStyle(.secondary).padding(60)
            }
        }
        .songDialog(host: host, picked: $picked)
        .task(id: "\(filter?.key ?? "")\(filter?.value ?? "")\(query)") {
            if !query.isEmpty { try? await Task.sleep(nanoseconds: 350_000_000) }
            if Task.isCancelled { return }
            model.reset(query, filter: filter)
        }
    }
}

private struct MenuItem: Codable, Hashable {
    let value: String
    let label: String
    let analysedCount: Int
}

private struct MenuItems: Codable {
    let artists: [MenuItem]
    let genres: [MenuItem]
    let playlists: [MenuItem]?
}

private struct Group: Hashable {
    let title: String
    let key: String?
    let value: String
}

/// Artist or genre as a card, covered by the art of its first song.
private struct GroupCard: View {
    @ObservedObject var host: Host
    let item: MenuItem
    let key: String
    let action: () -> Void
    @State private var cover: String?

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                ArtImage(host: host, path: cover, size: 250)
                Text(item.label).font(.system(size: 28, weight: .semibold)).lineLimit(1)
                Text("\(item.analysedCount) \(item.analysedCount == 1 ? "música" : "músicas")")
                    .font(.system(size: 22)).foregroundStyle(.secondary)
            }
            .frame(width: 250, alignment: .leading)
            .padding(.bottom, 6)
        }
        .buttonStyle(.card)
        .task {
            let params: [String: Any] = ["search": NSNull(), "filters": ["status": "analyzed", key: item.value], "sort": NSNull(), "skip": 0, "take": 1]
            cover = (try? await host.client.call("load_songs", ["params": params], as: SongPage.self))?.processed.first?.album_art_path
        }
    }
}

/// Home: shelves of artists, genres and songs, Discover-style; a shelf's "Ver todas" or a card opens the songs behind it.
struct HomeScreen: View {
    @ObservedObject var host: Host
    @StateObject private var songs: LibraryModel
    @State private var menu: MenuItems?
    @State private var group: Group?
    @State private var picked: Song?

    init(host: Host) {
        self.host = host
        _songs = StateObject(wrappedValue: LibraryModel(client: host.client))
    }

    var body: some View {
        if let group {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 24) {
                    Button { self.group = nil } label: { Label("Voltar", systemImage: "chevron.left") }
                    Text(group.title).font(.system(size: 54, weight: .bold)).lineLimit(1)
                    if group.key == "playlist" {
                        Spacer()
                        Button { host.playPlaylist(group.value) } label: { Label("Tocar tudo", systemImage: "play.fill") }
                            .buttonStyle(.borderedProminent).tint(Theme.accent)
                    }
                }
                .focusSection()
                .padding(.horizontal, 80)
                .padding(.top, 10)
                SongBrowser(host: host, query: "", filter: group.key.map { ($0, group.value) }).focusSection()
            }
        } else {
            shelves
        }
    }

    private var shelves: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 40) {
                shelf("Playlists", menu?.playlists, key: "playlist")
                shelf("Artistas", menu?.artists, key: "artist")
                shelf("Gêneros", menu?.genres, key: "genre")
                VStack(alignment: .leading, spacing: 16) {
                    header("Músicas") { group = Group(title: "Músicas", key: nil, value: "") }
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(spacing: 36) {
                            ForEach(songs.songs) { song in
                                SongCard(host: host, song: song) { picked = song }
                            }
                        }
                        .padding(.horizontal, 80).padding(.vertical, 20)
                    }
                }
                if menu == nil && songs.songs.isEmpty { ProgressView().frame(maxWidth: .infinity) }
            }
            .padding(.vertical, 10)
        }
        .songDialog(host: host, picked: $picked)
        .task {
            songs.reset("")
            menu = try? await host.client.call("load_library_menu_items", [:], as: MenuItems.self)
        }
    }

    @ViewBuilder
    private func shelf(_ title: String, _ items: [MenuItem]?, key: String) -> some View {
        let shown = (items ?? []).filter { $0.analysedCount > 0 }
        if !shown.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                Text(title).font(.system(size: 44, weight: .bold)).padding(.horizontal, 80)
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: 36) {
                        ForEach(shown, id: \.self) { item in
                            GroupCard(host: host, item: item, key: key) { group = Group(title: item.label, key: key, value: item.value) }
                        }
                    }
                    .padding(.horizontal, 80).padding(.vertical, 20)
                }
            }
        }
    }

    private func header(_ title: String, seeAll: @escaping () -> Void) -> some View {
        HStack {
            Text(title).font(.system(size: 44, weight: .bold))
            Spacer()
            Button("Ver todas", action: seeAll)
        }
        .padding(.horizontal, 80)
    }
}

struct SearchScreen: View {
    @ObservedObject var host: Host
    @State private var text = ""

    var body: some View {
        NavigationStack {
            SongBrowser(host: host, query: text.trimmingCharacters(in: .whitespaces))
                .searchable(text: $text, prompt: "Buscar músicas")
        }
    }
}

struct QueueScreen: View {
    @ObservedObject var host: Host
    @State private var picked: QueueEntry?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack {
                    Text("Fila").font(.system(size: 54, weight: .bold))
                    Text(host.queue.isEmpty ? "vazia" : "\(host.queue.count) \(host.queue.count == 1 ? "música" : "músicas")")
                        .font(.system(size: 28)).foregroundStyle(.secondary)
                    Spacer()
                    if host.current == nil, host.upNext == nil, !host.queue.isEmpty {
                        Button("Tocar a fila") { host.playNext() }.buttonStyle(.borderedProminent).tint(Theme.accent)
                    }
                }
                if host.queue.isEmpty {
                    Text("Use Início ou Buscar para escolher músicas, ou peça pelo celular.")
                        .font(.system(size: 28)).foregroundStyle(.secondary).padding(.top, 20)
                }
                ForEach(Array(host.queue.enumerated()), id: \.element.id) { index, entry in
                    Button { picked = entry } label: { QueueRow(host: host, entry: entry, position: index + 1) }
                        .buttonStyle(.card)
                }
            }
            .padding(.horizontal, 80)
            .padding(.vertical, 20)
        }
        .confirmationDialog(
            picked?.song.title ?? "", isPresented: Binding(get: { picked != nil }, set: { if !$0 { picked = nil } }),
            titleVisibility: .visible, presenting: picked
        ) { entry in
            if host.queue.first?.id != entry.id { Button("Subir para o topo") { host.moveToFront(entry.id) } }
            Button("Remover da fila", role: .destructive) { host.removeFromQueue(entry.id) }
            Button("Cancelar", role: .cancel) {}
        }
    }
}

struct QueueRow: View {
    @ObservedObject var host: Host
    let entry: QueueEntry
    let position: Int

    var body: some View {
        HStack(spacing: 28) {
            Text("\(position)").font(.system(size: 36, weight: .bold, design: .rounded)).foregroundStyle(Theme.accent).frame(width: 50)
            ArtImage(host: host, path: entry.song.album_art_path, size: 100)
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.song.title).font(.system(size: 32, weight: .semibold)).lineLimit(1)
                Text(entry.song.artist).font(.system(size: 24)).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            if let name = entry.addedBy, !name.isEmpty {
                HStack(spacing: 14) {
                    ProfileBadge(name: name, size: 56)
                    Text(name).font(.system(size: 28, weight: .semibold))
                }
            }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity)
    }
}
