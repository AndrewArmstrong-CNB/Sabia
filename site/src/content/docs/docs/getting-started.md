---
title: Getting Started
description: Install Sabiá and add your first songs.
---

## Install

Sabiá runs as a web app on a machine you control. Install the server on Linux with the [self-hosted guide](/docs/self-hosted/), or run it in a container with [Docker](/docs/docker/), then open its address in any current browser on your computer, tablet, or phone.

Supported audio formats: `.mp3`, `.flac`, `.ogg`, `.opus`, `.wav`, `.m4a`, `.aac`, `.wma`.

Supported video formats: `.mp4`, `.mkv`, `.avi`, `.webm`, `.mov`, `.m4v`.

UltraStar Deluxe songs (`.usdx`, plus `.txt` files whose contents look like USDX) are also picked up automatically and bypass the analyzer pipeline entirely. See [UltraStar Deluxe](/docs/usdx/) for the supported tags and folder layout.

## First Launch

On first launch, Sabiá will guide you through setup:

1. **Choose data folder** — select where cache, models, videos, vendor tools, and the library database are stored. After setup, Settings can split cache, videos, models, and vendor tools into separate folders.
2. **Downloads ffmpeg** — needed for audio/video processing
3. **Downloads uv** — Python package manager
4. **Installs Python 3.10** — via uv, isolated from your system Python
5. **Creates virtual environment** — with PyTorch, WhisperX, Demucs, and UVR models
6. **Downloads ML models** — stem separation and transcription models
7. **Pre-downloads video backgrounds** — Pixabay videos for the first session

This process takes a few minutes and shows a progress screen. After setup completes, Sabiá is ready to use.

<!-- TODO: screenshot of the setup/bootstrap progress screen -->

![Setup progress](images/setup.png)

## Adding Music

When prompted, select your music folder. Sabiá scans it for supported audio and video files. You can change this folder later from the sidebar actions menu.

## Browsing and Playing Songs

Use the song-list toolbar to switch between a compact table and an artwork grid. Search combines with sidebar selections and the toolbar's analysis-status and lyric-source filters, so you can narrow the library without losing context.

Select a song to open its details sidebar before playback. From there you can review the cover, metadata, and analysis state; adjust key and tempo; edit or provide lyrics; run analysis actions; play immediately; start [multiplayer](/docs/multiplayer/); or add the song to the playback queue.

Every row and card also has quick actions, so the common steps do not need the sidebar: the queue button adds the song to the bottom of the queue, the play button starts it, and the analyze button starts analysis. A right-click (or long press) on each of those buttons opens a small menu instead of running the default — add to the top of the queue, choose solo or multiplayer playback, or pick analyze or provide-lyrics.

Songs you want to keep together with their prepared audio and lyrics can be packed into a single `.nge` file from the details sidebar. See [Song Bundles](/docs/song-bundles/).

Open the queue from the toolbar to see what is next, reorder or remove songs, start the queue in solo or multiplayer mode, or clear it. Key and tempo choices are stored with each queued song.

Choose **Settings → Playback → Session mode** to open playback in a dedicated browser tab while the menu remains available for queue management. The same settings page controls master volume, lyric placement, lyric romanization, and independent lyric and pitch-graph scaling with a live preview.

## Analysis

Before most songs can be played as karaoke, they need to be analyzed:

1. Select a song from the library to open its details sidebar.
2. Start analysis from the available action.
3. Sabiá separates stems, finds or transcribes lyrics, and aligns their timing.
4. Results are cached — subsequent plays are instant.

Timed LRC / Enhanced LRC and UltraStar songs can skip some or all of this pipeline. See [Lyrics & Transcription](/docs/lyrics/#editing--providing-lyrics) and [UltraStar Deluxe](/docs/usdx/).

Use the song-list actions menu to analyze songs, cancel active analysis, refresh metadata, realign lyrics, reanalyze, or clear cached results across the current filtered list. You can also enable **Settings → Analysis → Auto-analyze** to queue newly discovered unanalyzed songs after each scan. Bulk actions respect the active search, sidebar selection, status filter, and lyric-source filter.

<!-- TODO: screenshot of the song library with a mix of analyzed/queued/not-analyzed songs -->

![Song library](images/library.png)

## Updating

Update the server, not the browser: re-run the installer for [self-hosted installs](/docs/self-hosted/#updating) or pull a new image for [Docker](/docs/docker/#updating). Your data stays in place.

## Force Re-setup

If something goes wrong with setup or dependencies, open the sidebar actions menu and select **Re-run Setup**. If you only need to move cache/models/videos/vendor files, use Settings so Sabiá migrates existing contents and avoids stale paths.
