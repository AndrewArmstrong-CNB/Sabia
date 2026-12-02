# Sabiá Studio

The desktop app that makes Sabiá songs: it separates the voice, finds and times the lyrics, lets you fix every word on a timeline, and exports finished songs for the server. See the [main README](../README.md#studio) for what it does.

Studio is standalone. Its Rust side (`src-tauri/`) depends on `app-core` and `app-api` by path and runs the same commands the server offers, in-process, so it needs no server and no sign-in. It keeps its own library, cache and AI models in the app data folder, apart from any Sabiá server on the same computer.

## Run and build

```bash
pnpm install
pnpm tauri dev       # the desktop app, with hot reload
pnpm tauri build     # installer for the current platform (macOS: .app and .dmg)
```

`src-tauri/` is its own Cargo workspace with its own `Cargo.lock`, seeded from the root one because `app-core` needs a `lofty` version that crates.io has since yanked. Keep the `@tauri-apps/*` npm packages on the same minor version as the `tauri` crates, or `tauri build` refuses to run.

### In a browser (front-end work only)

`pnpm dev` serves the UI at `http://localhost:1420` and proxies `/api` to a Sabiá server started **without** sign-in (`STUDIO_SERVER`, default `http://127.0.0.1:8089`). Folder pickers and `.nge` export need the desktop app.

## Checks

```bash
pnpm format
pnpm quality         # format check, lint and type check
```

## AI components

The first time you process a song, **Install components** downloads ffmpeg, a Python environment and the models, with a live log. Python 3.12 is used on macOS and 3.10 elsewhere. NVIDIA GPUs are used through CUDA when `nvidia-smi` is found; the panel shows which processor will run. If ffmpeg cannot be downloaded, one already installed on the computer is used.

## Windows

The **Studio (Windows)** workflow in `.github/workflows/studio-windows.yml` builds the installer on a Windows runner. It has not been run yet, and CUDA on Windows is untested.

## Layout

| Path                                         | What it holds                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/`                                       | React UI: song list, player and lyrics view, timeline, side panels, AI panel |
| `src/lyrics-edit.ts`, `src/lyrics-groups.ts` | Pure lyric editing: words, lines, lanes, syllables, repeated sections        |
| `src-tauri/src/main.rs`                      | The Rust shell: in-process commands, media reading, `.nge` and lyrics export |
