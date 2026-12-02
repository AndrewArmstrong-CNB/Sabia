# Notice

## Origin

Sabiá started from [Nightingale](https://github.com/rzru/nightingale) 1.4.1, created by rzru and developed with its contributors. Much of the Rust core (`app-core/`, `app-api/`), the web server and the web interface still comes from that work.

Nightingale is licensed under the GNU General Public License, version 3 or later. Sabiá is a modified version of it and is distributed under the same license: the full text is in [LICENSE](LICENSE). As the license asks, this notice states that the original program was changed.

## What changed

The [CHANGELOG](CHANGELOG.md) and the Git history list every change. In short, compared with Nightingale 1.4.1:

- Sabiá is a self-hosted web application only; the desktop build was removed.
- The web interface no longer processes songs. Separating voices, transcribing and aligning lyrics moved to **Studio**, a new desktop app in `studio/`.
- A **phone remote**, optional sign-in, per-TV sessions and an **Apple TV app** (`tvos/`) were added.
- The app, its data folder (`~/.sabia`) and its environment variables (`SABIA_*`) were renamed.

## Third-party services and software

Sabiá depends on open-source libraries, each under its own license, and can use online services such as [LRCLIB](https://lrclib.net) (lyrics) and the iTunes Search API (song details and covers). Their terms apply to the data they provide.
