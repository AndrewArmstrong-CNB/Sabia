# Sabiá Studio

The desktop app that makes Sabiá songs: it separates the voice, finds and times the lyrics, lets you fix every word in line-by-line blocks, and exports finished songs for the server. See the [main README](../README.md#studio) for what it does.

Studio is standalone. Its Rust side (`src-tauri/`) depends on `app-core` and `app-api` by path and runs the same commands the server offers, in-process, so it needs no server and no sign-in. It keeps its own library, cache and AI models in the app data folder, apart from any Sabiá server on the same computer.

## Run and build

```bash
pnpm install
pnpm tauri dev       # the desktop app, with hot reload
pnpm tauri build     # installer for the current platform (macOS: .app and .dmg)
```

`src-tauri/` is its own Cargo workspace with its own `Cargo.lock`, seeded from the root one because `app-core` needs a `lofty` version that crates.io has since yanked. Keep the `@tauri-apps/*` npm packages on the same minor version as the `tauri` crates, or `tauri build` refuses to run.

### In a browser (front-end work only)

`pnpm dev` serves the UI at `http://localhost:1420` and proxies `/api` to a Sabiá server started **without** sign-in (`STUDIO_SERVER`, default `http://127.0.0.1:8089`). Folder pickers and project export need the desktop app.

## Checks

```bash
pnpm format
pnpm quality         # format check, lint and type check
```

## AI components

The first time you process a song, **Install components** downloads ffmpeg, a Python environment and the models, with a live log. Python 3.12 is used on macOS and 3.10 elsewhere. NVIDIA GPUs are used through CUDA when `nvidia-smi` is found; the panel shows which processor will run. If ffmpeg cannot be downloaded, one already installed on the computer is used.

## Settings and updates

The gear at the top of the song list opens **Configurações**:

- **Sobre** — the program version and the folder where it keeps its data.
- **Atualizações** — checks the project's GitHub releases for a newer Studio. It looks for published (not draft, not pre-release) releases tagged `studio-vMAJOR.MINOR.PATCH`, so the server's own `v*` releases are ignored, and it only opens the release page; nothing is installed automatically.
- **IA** — automatic: there is nothing to set. **Avançado** still holds the voice separator, the aligner, the transcription engine, model, effort and batch size, and reinstalling the AI components; they are stored in the engine's configuration and apply to the next processing. When any of them differs from the automatic choice, **Voltar ao automático** clears them all.

The separator is chosen per song, in its AI bar: **Tirar todas as vozes** separates it again with BS-RoFormer when some voice is left in the instrumental, and **Manter os backings** goes back to Mel-Band Karaoke. Lyrics stay as they are.

## Server node

**Servidor** (in Configurações) connects Studio to a Sabiá server, so it works as a node for the webapp:

- **Connect** with a token created in the webapp (Request a song → Studio nodes), or with an administrator's account, which makes a token of its own for this computer. Accounts with two-step verification must use a token. The address and token are kept in `server.json` in the app data folder, readable only by you. Disconnecting only forgets them: remove the node in the webapp to revoke the token.
- **While Studio is open** it reports every 15 seconds that it is online (with its version and whether the AI is installed) and lists the requests an administrator approved. A request left with a Studio that stops answering returns to the queue after five minutes.
- **Make a request** — press Process on a request. Studio first looks for the song in your music folder (and says so when it is there); when it is not, it asks Alacarte for it and waits for it to reach the folder. It then fills in the title, artist, album, genre and cover from the request, runs the whole processing, saves the project in the output folder set in Settings and uploads that same project to the server. The project is a `.sabia` bundle (the same container as a `.nge` export, version 2): the playback files (stems, lyrics, cover) plus everything else the cache holds for the song (as `cache.*` entries) and the Studio's own state (`studio` in the manifest). A server older than this version refuses it and needs updating. The request page shows each step. A YouTube Music or Spotify link on a request is only a reference; Studio never downloads from them.
- The server must use a music folder (not Plex, Jellyfin or Navidrome) to receive songs.

To publish an update, keep the version equal in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then publish a release tagged `studio-v<version>` with the installers.

## Windows

The **Studio (Windows)** workflow in `.github/workflows/studio-windows.yml` builds the installer on a Windows runner. It has not been run yet, and CUDA on Windows is untested.

## Layout

| Path                                         | What it holds                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/`                                       | React UI: song list, player and lyrics view, line blocks, side panels, AI panel          |
| `src/lyrics-edit.ts`, `src/lyrics-groups.ts` | Pure lyric editing: words, lines, lanes, syllables, repeated sections                    |
| `src-tauri/src/main.rs`                      | The Rust shell: in-process commands, media reading, project (`.sabia`) and lyrics export |
