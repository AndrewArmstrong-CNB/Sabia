<p align="center">
  <img src="client/src/assets/images/logo.webp" alt="Sabiá" width="400">
</p>

<p align="center">
  A self-hosted karaoke system: make songs on your computer, sing them from the browser, a phone or your Apple TV.
</p>

<p align="center">
  Sabiá is based on <a href="https://github.com/rzru/nightingale">Nightingale</a> by rzru and its contributors, and is distributed under the same GPL-3.0 license.
</p>

<p align="center">
  <a href="https://github.com/AndrewArmstrong-CNB/sabia/actions/workflows/release.yml"><img alt="Build" src="https://img.shields.io/github/actions/workflow/status/AndrewArmstrong-CNB/sabia/release.yml?style=flat-square&label=build"></a>
  <a href="https://github.com/AndrewArmstrong-CNB/sabia/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/AndrewArmstrong-CNB/sabia?style=flat-square"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue?style=flat-square"></a>
</p>

<p align="center">
  <a href="#webapp">Webapp</a> ·
  <a href="#apple-tv-tvos">Apple TV</a> ·
  <a href="#studio">Studio</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/AndrewArmstrong-CNB/sabia/releases/latest">Downloads</a>
</p>

---

## How the pieces fit

Sabiá has one server and three apps. Songs are **made** in Studio, **stored and served** by the server, and **sung** from the webapp, a phone or the Apple TV.

```mermaid
flowchart LR
    Studio["Studio<br/>(desktop, makes songs)"] -- ".nge files" --> Library[("Music folder")]
    Library --> Server["Sabiá server<br/>(Rust)"]
    Server --> Web["Webapp<br/>(browser + phone remote)"]
    Server --> TV["Apple TV app<br/>(display)"]
    Web -. "controls" .-> TV
```

| Part | Where | What it is for |
| --- | --- | --- |
| [Webapp](#webapp) | `client/`, served by `client/src-server/` | Browse finished songs, queue them, sing in the browser, and run the phone remote |
| [Apple TV](#apple-tv-tvos) | `tvos/` | A big-screen display that plays the queue with karaoke lyrics |
| [Studio](#studio) | `studio/` | A desktop app that separates the voice, finds and times the lyrics, and exports finished songs |

The webapp and the Apple TV app only play finished songs. Everything that processes audio or edits lyrics lives in Studio.

---

## Webapp

The web app is what the server serves to any current browser. It is for playing, not for making songs.

- **Library** — shows finished songs from a folder, Plex, Jellyfin or Navidrome. Songs that have not been processed yet are hidden.
- **Sing in the browser** — synchronized lyrics, microphone pitch scoring, key and tempo shifts, guide vocals, latency compensation, two to four local players, scoreboards and profiles.
- **Backgrounds** — source video, GPU shaders, Pixabay loops, or your own images, videos and shaders.
- **Phone remote** — scan the QR code (or type the invite code) to open `/q` on a phone: Discover (artists, genres, songs), Search and the queue, with a profile per phone and a mini player that opens the playback controls.
- **Apple TV sessions** — every Apple TV is its own session with its own queue, name and invite code. Pick which one to control; with one selected, the queue panel plays, pauses, skips, seeks and sets the guide vocal volume on that TV.
- **Song requests** — search the iTunes catalogue, request a song (a YouTube Music or Spotify link is kept only as a reference) and follow its status. With sign-in on, an administrator approves requests first and manages the Studio nodes (each gets its own revocable token).
- **Sign-in** — optional accounts with password, authenticator app or passkeys (`SABIA_AUTH=true`); a QR-paired phone gets queue-only access.

### Run it

```bash
git clone https://github.com/AndrewArmstrong-CNB/sabia.git
cd sabia
pnpm --dir client install --frozen-lockfile
cargo run -p server          # API and embedded bundle on http://localhost:8080
pnpm --dir client dev        # hot-reloading UI on http://localhost:1420, proxied to the server
```

Point the server at your songs with `SABIA_LIBRARY_PATH` (data goes to `~/.sabia`, or `SABIA_DATA_PATH`). Production bundle and binary:

```bash
pnpm --dir client build
cargo build --release -p server
```

On a server set up with `scripts/install.sh` (a Proxmox LXC, for instance), type `update` as root to install the newest release: it checks the download's sha256, restarts the service and goes back to the previous version if the new one does not start. Servers installed before this existed can get the command with `curl -fsSL https://raw.githubusercontent.com/AndrewArmstrong-CNB/sabia/main/scripts/update.sh -o /usr/local/bin/update && chmod +x /usr/local/bin/update`.

Release binaries cover Linux x86_64 and aarch64; see the upstream [self-hosted](https://nightingale.cafe/docs/self-hosted.html) and [Docker](https://nightingale.cafe/docs/docker.html) guides.

---

## Apple TV (tvOS)

A SwiftUI display app in [`tvos/`](tvos/). It plays the queue full screen and publishes its status so phones and the webapp can control it. It has no microphone and no scoring.

- **Own session** — each TV has its own queue, an editable name and a six-character invite code (like `EX24PW`), listed in the webapp.
- **Setup from a phone** — on first launch the TV shows a QR code: scan it, enter the server address, user and password, or type them on the TV.
- **Home** — a house on the left, Search · Playing · Queue in a Liquid Glass bar in the middle and a gear on the right, over shelves of artists, genres and songs with covers. Pick a song to play it now or add it to the queue; songs picked on the TV carry no singer.
- **Karaoke** — two lyric lines with word-by-word highlight, the song's cover and progress in a corner, an animated background or the song's own video, and an "up next" screen with the singer's profile before each song.
- **Sound in sync** — lyrics and video follow the delay the system reports for the sound output; for a Bluetooth speaker that is still off, the settings time it with an iPhone's microphone (Continuity Camera: Apple TV 4K 2nd generation or later, iOS 17 or later) and adjust by themselves. Once per output.
- **Joining** — a small QR code in the lower corner lets phones join the session.
- **Follows the webapp** — lyrics style, background, volumes, auto-continue and countdown come from the web settings.

Requires tvOS 17 or later (Liquid Glass on tvOS 26) and Xcode with [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```bash
cd tvos
xcodegen            # generates Sabia.xcodeproj (not committed)
open Sabia.xcodeproj
```

Status: runs on an Apple TV 4K (3rd generation).

---

## Studio

A standalone desktop app ([Tauri 2](https://tauri.app) + React, engine in Rust) in [`studio/`](studio/). It needs no server and no sign-in; it keeps its own library, cache and AI models.

- **Library and metadata** — pick a music folder, edit cover, name, artist, album and genre, or fill them in from an online music catalogue.
- **Process** — one button separates the voice, takes the lyrics from LRCLIB first (its Lyricsfile with word timing, then line timing, then LRC, then plain text) of about the same length, and has the local AI place every word inside its line. You can also run each step on its own.
- **Lyrics** — import from LRCLIB, an `.lrc` file or pasted LRC/Enhanced LRC; shift all the lyrics at once; write lines by hand or tap along to the music to time each word; lines can be lead, duet or backing voice.
- **Timeline editor** — drag word blocks on the waveform, stretch them, select several, split into syllables, snap to neighbours, the playhead and vocal onsets, undo and redo, and link repeated choruses so editing one edits them all.
- **Export** — `.nge` song bundles for the server, plus Enhanced LRC (`.lrc`) and Apple Music TTML (`.ttml`).
- **Server node** — in Settings → Servidor, connect Studio to a Sabiá server with a token from the webapp or an administrator's account. While Studio is open it shows up as an online node and lists the approved song requests: pick your own audio file for one and Studio copies it into the library, fills in the details and cover, runs the whole processing and uploads the finished `.nge` to the server. Studio never downloads audio from YouTube Music or Spotify.
- **Settings** — the program version, a check for newer releases, and the AI's model, effort, separator and aligner.
- **Local AI** — the AI components (ffmpeg, Python, PyTorch, WhisperX, Demucs/UVR, Qwen3 aligner) are installed on first use, with a progress log; several gigabytes are downloaded. NVIDIA GPUs are used through CUDA when `nvidia-smi` is found, Apple silicon through Metal, otherwise the CPU.

```bash
cd studio
pnpm install
pnpm tauri dev      # run
pnpm tauri build    # installer for the current platform
```

Put the exported `.nge` files in the folder the server watches (`SABIA_LIBRARY_PATH`) to sing them in the webapp or on the Apple TV.

Status: built and used on macOS (Apple silicon). The Windows installer is built by the **Studio (Windows)** workflow in GitHub Actions; that build, and CUDA on Windows, have not been run yet.

---

## Architecture

```mermaid
flowchart LR
    UI["React UI"] --> Bridge["Typed bridge / client"]
    Bridge --> Web["HTTP + WebSocket server"]
    Web --> API["app-api command contract"]
    API --> Core["app-core"]
    Core --> Sources["Folder / Plex / Jellyfin / Navidrome"]
    Core --> Storage["SQLite library + cache"]
    Core --> Analyzer["Local Python analyzer"]
    Studio["Studio (Tauri)"] --> API
    TV["Apple TV app"] --> Web
```

The webapp, the Apple TV app and Studio use the same command contract. The server exposes it over HTTP and WebSocket; Studio calls it in-process. The analyzer runs as a persistent local process over token-authenticated loopback IPC, and its artifacts are cached by BLAKE3 source hash.

### Repository layout

| Path | Responsibility |
| --- | --- |
| `app-core/` | Shared application behavior, source adapters, persistence, media serving, analyzer orchestration and analyzer scripts |
| `app-api/` | Shared command contract, dispatch, state, events and error classification |
| `client/src/` | The webapp: React interface, feature modules, typed runtime bridge, playback and microphone processing |
| `client/src-server/` | Axum HTTP/WebSocket server and embedded web bundle |
| `tvos/` | The Apple TV app (SwiftUI, generated with XcodeGen) |
| `studio/` | The Studio desktop app (`src/` React UI, `src-tauri/` Rust shell on `app-core`) |
| `site/` | Astro website and mdBook user guide |
| `docker/`, `scripts/` | Container and bare-metal self-hosted distribution |
| `.github/workflows/` | Quality checks, server releases and the Windows Studio build |

## Development

| Tool | Version |
| --- | --- |
| Rust | 1.94.1, pinned by `rust-toolchain.toml` |
| Node.js | 22.12 or newer |
| pnpm | 11.2.2 |
| Xcode + XcodeGen | for `tvos/` only |

Before submitting a change, run the checks of the part you touched:

```bash
pnpm --dir client format && pnpm --dir client quality    # webapp and Rust workspace
pnpm --dir studio format && pnpm --dir studio quality    # Studio front end
pnpm --dir site build                                    # website and guide
```

## Contributing

Open an issue before larger work, branch from the default branch, keep each change focused, and add a short user-facing entry under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md) when behavior changes. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Releasing

Tags matching `v*` trigger [the release workflow](.github/workflows/release.yml): it verifies the tag against the manifests, extracts the notes from [CHANGELOG.md](CHANGELOG.md) and creates a draft with the self-hosted server archives. Studio and the Apple TV app are not released by it yet.

```bash
git tag v<version>
git push origin v<version>
```

## Origin and migration

- Sabiá started from [Nightingale](https://github.com/rzru/nightingale) 1.4.1 by rzru and its contributors; see [NOTICE.md](NOTICE.md).
- Sabiá keeps its data in `~/.sabia` (override with `SABIA_DATA_PATH`) and reads `SABIA_*` environment variables. It does not read an existing `~/.nightingale` folder: move it yourself if you want to keep your library, caches and models, and fix the absolute paths saved inside `config.json`.
- Automatic updates are off until Sabiá publishes its own signed releases.
- The guide at [nightingale.cafe](https://nightingale.cafe/docs/) describes the original app, including analysis inside the web interface, which Sabiá moved to Studio. Names of settings and variables differ where noted above.

## License

GPL-3.0-or-later — see [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
