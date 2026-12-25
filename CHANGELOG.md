# Changelog

All notable changes to Nightingale are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The release pipeline (`.github/workflows/release.yml`) extracts the section
matching the pushed tag (e.g. `v0.6.0` -> `## [0.6.0]`) and uses it as the
GitHub Release body. If a section is missing the release is still created
with a fallback body, but ideally every tagged version has its own entry
below.

## [Unreleased]

### Fixed

- Apple TV: Japanese, Korean and Chinese lyrics show the romanized reading above each word, as in the browser.

## [0.1.38] - 2026-12-25

### Added

- Playlists have a "Play all" button, in the library, on phones and on the Apple TV: every song goes to the queue in the playlist's order.

## [0.1.37] - 2026-12-25

### Added

- Apple TV: "Sincronizar o som com o iPhone", in the settings, matches the lyrics and the video to a Bluetooth speaker. The iPhone's microphone listens to a few beeps and the TV sets the delay by itself. Each sound output keeps its own adjustment.

### Changed

- Apple TV: lyrics change lines without moving, growing or bouncing.
- Apple TV: the app has the Sabiá as its icon.

### Fixed

- Apple TV: lyrics and backgrounds move smoothly on a 4K TV instead of stuttering.
- Apple TV: lyrics and video wait for the delay of the sound output instead of running ahead of it.
- Apple TV: the song goes on when a Bluetooth speaker connects or disconnects in the middle of it.
- Apple TV: songs saved without a language show their lyrics.
- Apple TV: text stays readable when the TV uses the light appearance.
- The Sabiá logo no longer has grey leftovers under its feet.
- The browser tab and the iPhone home screen show the Sabiá instead of the old blue bird.

## [0.1.36] - 2026-12-22

### Fixed

- Words are timed right when the synced lyrics found online were made for another release of the song, with a different intro or speed.

## [0.1.35] - 2026-12-22

### Added

- Japanese duet lyrics marked with (男), (女) and (男女) are imported with who sings each part: first voice, second voice or together.
- Searching for lyrics by hand also shows the same song by other artists when there is nothing for yours.

### Changed

- Words are timed closer to the singing: the AI listens to both the separated voice and the whole song, so aligning takes a little longer.
- Duets show which color is the first voice and which is the second, even when no singer was chosen.
- Sabiá Studio: main, duet, together and backing lines have their own colors in the line list, the word blocks and the preview.

### Fixed

- Aligned words no longer pile up on the same instant, and Japanese phrases are split into their words.
- Saving and realigning a song no longer makes its lines overlap.
- Romaji of 昨夜 (yuube), 見覚え (mioboe), 蒼白き (aojiroki) and other words follows how they are sung.
- Lines both singers sing together in Apple Music lyrics (.ttml) are imported as together, not as the first voice.
- Backing vocals written inside a phrase, like "どこにいるの (ここにいるよ)", become lines of their own on import and with "Separar o que está entre ( )".
- Sabiá Studio: choosing who sings a Japanese or Chinese line no longer adds spaces between its words, and the word blocks sit side by side again.
- Korean romanization is written the way it is sung: 없어 is eopseo, 사랑은 is sarangeun, 감사합니다 is gamsahamnida.
- Pinyin of lyrics in traditional characters uses the right reading of 著, 得, 長, 樂, 地 and other characters with more than one.
- Sabiá Studio: the sound no longer goes silent until the app is restarted.

## [0.1.34] - 2026-12-22

### Added

- Sabiá Studio: when some voice is left in the instrumental, "Tirar todas as vozes" separates that song again and keeps its lyrics; "Manter os backings" goes back.
- Sabiá Studio: "Gerar romaji de novo", in the Letra tab, redoes the romaji of a song you already have.

### Changed

- Sabiá Studio: the AI settings are automatic, with the old options under "Avançado" and one button to go back to automatic.
- Separating a processed song again no longer takes it off the ready songs, and a failed attempt keeps the audio it had.

### Fixed

- Japanese lyrics timed by line or phrase get their romaji with spaces between the words (hitoripotchi no yoru).
- Romaji uses the reading that is sung for many common words: 私 is watashi, 明日 is ashita, 何か is nanika, 君 is kimi, お母さん is okaasan, 美しく is utsukushiku, ティ is ti. A reading written in the lyrics, like 舗道(みち), is followed.
- Sabiá Studio: unsaved lyric edits are no longer lost without asking when the AI finishes.

## [0.1.33] - 2026-12-22

### Added

- Experimental SOFA singing aligner for English and Japanese lyrics: choose it under Studio's settings (or set `align_backend` to `sofa`) for word timings tuned to sung vocals on songs with timed lyrics. Anything it cannot handle falls back to the Qwen aligner. Its models are released for non-commercial use only.

### Changed

- Sabiá Studio: importing an LRC that only times its lines now has the AI time every word, for new songs too. The option is already ticked for these lyrics, stays off for lyrics that time each word, and can be changed before importing.

### Fixed

- Lyrics aligned on a Mac are timed word by word again: most lines had all their words lit at once at the start of the line. Songs aligned before need "Realign lyrics" once.
- Choir and answered lines that the voice separation leaves in the instrumental are now timed from the original song.
- Imported and edited lyrics are no longer replaced by the lyrics file next to the song when the AI times or realigns them.
- Aligned lyrics keep the text as written (punctuation, hyphens and Korean spacing), their own line breaks, and who sings each line in duets.
- Japanese and Chinese TTML lyrics keep the time of every word, and Enhanced LRC files saved in those languages no longer gain spaces between words.
- Chinese pinyin picks the right reading of characters that have more than one (音乐 is yīn yuè).
- The "timing may be wrong" warning no longer shows up on well aligned lyrics.

## [0.1.32] - 2026-12-19

### Added

- Quiz: pick a game from cards: guess songs from a single era (the 70s, 90s, 2000s…), or choose a mode — complete the lyric, what song is playing, trivia (artist, album and decade) or everything mixed. In "complete the lyric" the music plays and goes silent right at the missing word, then plays the word once the answer is revealed. Trivia gained a "Which album?" question.

### Fixed

- Quiz: question counters and scores showed raw placeholders such as "{value1}" instead of the numbers.

## [0.1.31] - 2026-12-18

### Added

- Quiz: a new party game for everyone connected by phone. Open "Quiz" in the profile menu, pick the kinds of questions (guess the song from a sample, complete the lyric, who sings it, which decade), scan the QR code and play. Answers are scored by speed, and the scores update on every phone.
- Library: songs now keep their release year. It is read from the file, filled in from the music catalogue on "Refresh metadata" (including Studio songs, where only the year is added) and can be edited in "Edit song info".

## [0.1.30] - 2026-12-18

### Added

- Library: you can now set a song's language by hand, in "Edit song info", or for many songs at once with "Set language" when selecting songs. A language you set stays as it is: analysis and "Refresh metadata" do not change it, and choosing "Automatic" hands it back to detection.

## [0.1.29] - 2026-12-18

### Added

- Library: a new "Languages" section in the sidebar filters songs by language, with how many songs each one has. Songs without a known language are grouped under "Unknown language".

## [0.1.28] - 2026-12-18

### Added

- Library: "Refresh metadata" now also looks songs up in the iTunes catalogue and fills in what is missing (artist, album, genre and cover) when the match is certain. Anything already set, or edited by you, stays as it is. Songs from Sabiá Studio are left out.

## [0.1.27] - 2026-12-18

### Fixed

- Library: songs from Sabiá Studio projects and exports now get their language too, from their lyrics, and "Refresh metadata" fills it in for the ones already in your library.

## [0.1.26] - 2026-12-18

### Fixed

- Library: "Refresh metadata" on all songs now includes songs that have not been analyzed yet, not only analyzed ones.

## [0.1.25] - 2026-12-18

### Added

- Library: you can now search songs by language code, like `pt` or `en`.
- Library: songs now show their language even before they are analyzed, taken from the file's language tag or from their lyrics. Use "Refresh metadata" to fill it in for songs already in your library.

## [0.1.24] - 2026-12-18

### Added

- Phone: each song in the song list now has an adjust button next to the add button, to pick its key and tempo before it joins the queue.

### Changed

- Queue: the countdown before a queued song now runs on the loading screen, over the song's cover, while the song loads. When it ends, the loading screen fades into the song instead of cutting to it.

### Fixed

- Phone: a phone that connects through the QR code is no longer put on the host's profile. It is asked who is singing as soon as it connects, and can only queue songs once it has chosen.
- Screen: the 3-2-1 before the lyrics return is back beside the lyrics, as before, instead of a large number in the middle of the screen. The middle only shows a short "Wait" message during longer pauses.
- Lyrics: at the start of a line that follows a pause, a "Wait" or "Next lyrics in" message with a large number no longer flashes for a moment.

## [0.1.23] - 2026-12-18

### Added

- Screen: a "Score the singing" option in the screen's Sound panel. Turned off, the session shows no stars or points, does not listen to the singers and saves no scores.

### Fixed

- Screen: a screen session stays available for as long as its window is open, even when the browser slows the page down in the background, and closes as soon as its last window is closed.
- Screen: the countdown between lyrics is shown once, as the large number, instead of twice.
- Screen: a screen left idle no longer stops answering. After a while it could lose its connection to the server and ignore "play" until the page was reloaded; it now reconnects by itself and starts the queue.

## [0.1.22] - 2026-12-18

### Fixed

- Lyrics: a line no longer leaves the screen before its last word is sung. In songs with backing vocals ("Rolling in the Deep" at 2:00) the next line used to replace it while it was still being sung.

## [0.1.21] - 2026-12-18

### Changed

- Lyrics: a line both singers sing together ("Juntos") is shown twice, the lead singer's line on top in the lead color and the second singer's line below it in the duet color, each lit word by word. The preview of the next line is doubled the same way.

## [0.1.20] - 2026-12-18

### Fixed

- Lyrics: a duet line longer than eight words was cut in pieces for the screen and the pieces lost their singer, so the end of the line came out in the lead singer's color (in "Shallow", at 1:32, the last word of "In all the good times, I find myself longing"). Every piece keeps the singer of its line.

## [0.1.19] - 2026-12-18

### Fixed

- Lyrics: a bracketed piece of a duet line, such as "(shallow)" in "In the (shallow)", was shown in the lead singer's color. It now takes the color of the line it belongs to.

## [0.1.18] - 2026-12-18

### Fixed

- A server that never ran the components setup (one that only receives finished songs) no longer fails on the first key or tempo change with "could not run ffmpeg": it fetches ffmpeg by itself, or links the one on the system, and then shifts.

## [0.1.17] - 2026-12-18

### Fixed

- Key and tempo changes no longer fail on a server without the downloaded components or whose ffmpeg has no rubberband filter: it uses the ffmpeg on the system's path when there is none in the components folder, and shifts with plain resampling when the filter is missing. A failure now says what is missing.

## [0.1.25] - 2026-12-18

### Changed

- Sabiá Studio saves and sends the whole project as a `.sabia` file (the same container as a `.nge` export, version 2). A server older than 0.1.16 does not index `.sabia` files and needs updating.

## [0.1.16] - 2026-12-18

### Changed

- The server reads the Studio's whole project as a `.sabia` file as well as `.nge` exports, stores an upload under the extension that matches what it holds, and shows no badge on a `.sabia` (only a `.nge` export has the NGE one).

### Fixed

- Changing the key a second time shifted the stems of the key chosen before, so the sound ended up higher than the key shown. The shift now always starts from the original key's stems.

## [0.1.15] - 2026-12-18

### Added

- The song list has a Genre column and the song details show the genre.

## [0.1.24] - 2026-12-18


### Changed

- Sabiá Studio sends the whole project to the server, not an export: the playback files plus the rest of the song's cache (`cache.*` entries) and the Studio's state (key, tempo, metadata locks under `studio`). It is a `.nge` of version 2; the server reads both versions, but a server older than 0.1.14 refuses version 2. The file saved in the output folder is the same project.

## [0.1.14] - 2026-12-18

### Added

- Duets: queuing a song with a second voice asks who sings each part (from the saved profiles). With two microphones the song starts with both singers, each scored only on their own lines (a line sung together counts for both), and the lyrics screen names them in the color of their part.
- Lyrics: a line sung over another (two singers at once) is shown together with it, and a line sung by both has a color of its own.
- The server accepts the Studio's whole project (a `.nge` of version 2) and still reads exports (version 1).

### Fixed

- Lyrics: backing vocals sit above the lead line without pushing it down, and a duet backing line keeps the second singer's color instead of the lead's.
- Screens (sessions) continue on their own to the next song, show the song's timeline, a wait message with a countdown before the lyrics return (configurable), and keep their own sound output.

## [0.1.13] - 2026-12-18

### Fixed

- The server image failed to build in 0.1.12 because the settings schema in the client was missing `export_dir`, `alacarte_url` and `alacarte_token`.

## [0.1.12] - 2026-12-18

### Changed

- "Abrir tela" opens a screen that is a session of its own: its queue is controlled from the main window's session picker, and its QR code (which pairs a phone with that session) stays at the bottom right, over the idle page and over playback.

### Fixed

- A phone that scanned a screen's QR joined the main window's session, so the song played in the original browser instead of on the screen.

## [0.1.23] - 2026-12-17

### Changed

- Sabiá Studio: a request whose song is not in the music folder is first downloaded ("Baixar"); once it is checked in the folder, "Processar" is offered. A downloaded song is no longer processed and sent to the server on its own.

## [0.1.22] - 2026-12-14

### Fixed

- Sabiá Studio: "Romaji do texto todo" accepts a reading with other word breaks than the lyrics: the entries of a line are shared among its words by length.

## [0.1.21] - 2026-12-14

### Added

- Sabiá Studio: "Romaji do texto todo" edits the readings of the whole lyrics in one text.
- Sabiá Studio: a line can be sung by "Juntos" (both singers together), written `v12:` in LRC and as two agents in TTML.
- Sabiá Studio: the song list can be filtered to the songs that are on the server ("No servidor") or still to be sent ("Falta enviar").
- A `.nge` carries the song's genre, which the server reads.
- A `.nge` keeps the hash of its source audio and the time of its export, so a song sent again is recognised. Studio asks whether to update the song the server already has or keep both, and the server replaces it in place, keeping its playlists.


## [0.1.20] - 2026-12-14

### Added

- Sabiá Studio: the song list shows a "no servidor" tag on songs the server already has.

### Fixed

- Sabiá Studio: opening the app scans the music folder, and Recarregar scans it too, so songs that arrived while it was closed (a synced folder) appear in the library.

## [0.1.19] - 2026-12-14

### Fixed

- Sabiá Studio: a request whose song is already processed in the music folder is only exported and sent to the server, instead of being processed again (the button says "Enviar ao servidor").

## [0.1.18] - 2026-12-14

### Changes

- Sabiá Studio: what is written between parentheses in a lyric line becomes a backing-vocal line of its own when lyrics are imported (LRC, a `.lrc` or `.ttml` next to the song, LRCLIB), with the time of its words when they have one.
- Sabiá Studio: the lyrics editor has a button that splits the parenthesised words of the lines already in a song into backing-vocal lines.

## [0.1.17] - 2026-12-14

### Changes

- Sabiá Studio: a request asks the Alacarte server for the song when the music folder does not have it, waits up to five minutes for it to arrive and then processes it.
- Sabiá Studio: a `.ttml` with the same name as the song's audio is imported automatically when the song is analysed, before the `.lrc` and LRCLIB; with the time of every word, nothing is left to generate.
- Sabiá Studio: the requests it sent stay listed as "Disponível no servidor".

## [0.1.16] - 2026-12-14

### Changes

- Sabiá Studio: Settings has a folder for the music and one for the output; exported `.nge` projects go to the output folder without asking each time.
- Sabiá Studio: a lyrics file (`.lrc`) next to the song is used before LRCLIB when the song is analysed.
- Sabiá Studio: lyrics can be imported from a TTML file, with the time of each word when the file has it.
- Sabiá Studio: a request has one Process button. It uses the song when the music folder already has it, and otherwise asks Alacarte for it; the project is saved in the output folder and sent to the server.
- Sabiá Studio: Alacarte (server address and token) is set in Settings, and a notice says so while it is not set.

### Removed

- Sabiá Studio: SpotDL and the Playlist tab, which depended on it. Downloading a song through Alacarte is not wired yet.

## [0.1.14] - 2026-12-13

### Changes

- Sabiá Studio: right-click a song in the list to delete it, with a confirmation first.
- Sabiá Studio: several requests can be made at the same time, instead of waiting for the one being processed to finish.
- Sabiá Studio: the lyrics editor shows the romaji (or other reading) of each word and lets you correct it, and Japanese, Chinese and Korean lyrics that are pasted, imported from an LRC or timed by hand get their romaji when they are saved.

## [0.1.11] - 2026-12-13

### Changes

- Songs always look for lyrics on LRCLIB first: when it times every word, those timings are used as they are and only the vocals are separated; when it only times the lines, the words are aligned inside each line; when it has nothing, the lyrics are generated from the audio.

## [0.1.13] - 2026-12-13

### Changes

- Sabiá Studio: vocal separation gains a BS-RoFormer option that keeps every voice, backing vocals included, in the vocals track.

### Fixes

- Sabiá Studio: editing lyrics no longer erases the romanized readings of Japanese, Chinese and Korean songs; a word whose text you change simply loses its old reading.
- Sabiá Studio: after aligning lyrics, the editor warns when the timing looks wrong (words over silence, overlapping words, squeezed or stretched lines) and lists the lines to check.
- Sabiá Studio: a request made from a download now waits for the song to finish processing before it is sent to the server, instead of failing with a missing-stems error.
- Sabiá Studio: when YouTube refuses a song, the SpotDL download tries SoundCloud instead of giving up.

## [0.1.10] - 2026-12-13

### Changes

- When searching for a song to request, in the web app, on the /pedir page and in Sabiá Studio, each result now says whether LRCLIB has lyrics timed word by word, line by line, or without timing.
- Vocal separation adapts to your graphics card memory, runs faster on NVIDIA GPUs and retries with smaller chunks instead of failing when memory runs out. If the karaoke model cannot run, a full-mix vocal model and then Demucs take over, and the model used is saved with each song.

### Fixes

- Lyrics alignment keeps each word inside its own line, so words no longer slip into the next line, and instrumental markers such as ♪ or [Instrumental] are left out of the alignment but keep their times.

## [0.1.12] - 2026-12-12

### Changes

- Sabiá Studio: the Search tab plays a 30 second preview of each result before downloading it.

## [0.1.11] - 2026-12-12

### Changes

- Sabiá Studio: a Playlist tab reads a Spotify playlist or album with SpotDL, flags the songs the server already has, and downloads the ones picked one after the other, optionally queueing them for processing.
- Sabiá Studio: requests and songs the server already has are flagged ("Already on the server"), using the server's new song list.
- Sabiá Studio: the tabs of the song list wrap instead of leaving the sidebar.

## [0.1.9] - 2026-12-12

### Changes

- Server: the invite page (`/pedir`) and the requests screen of the web app play a 30 second preview of each song found, so people can check it is the right one before asking.
- Web app: the requests dialog no longer scrolls sideways.

## [0.1.8] - 2026-12-12

### Features

- Server: administrators get a select mode in the song list (checkbox on every song in the table and card views, select all, clear) with a bulk delete.
- Server: administrators make playlists for everyone (sidebar menu > Playlists, or "Add to playlist" in select mode); they show up in the library, the remote's Discover and the tvOS home, and survive rescans.
- Lyrics: backing vocal lines (marked as backing in Studio, written in parentheses or tagged `bg:` in LRC) are shown on a line of their own above the lead line in the web player, the TV and Studio's preview, instead of in the sequence of lead lines. `bg:` and parenthesised LRC lines are recognised on import; the second singer of a duet keeps its own colours and travels in the `.nge`.
- Server: song requests by invite. An administrator creates lists with a name and an invite code (Requests > Invite lists); guests open `/pedir`, type the code, pick or create a profile that is only a name, search the iTunes catalogue and ask for songs. Songs the server already has, or that were already asked for, are flagged before asking. The requests reach Sabiá Studio through the usual queue, straight away or after an administrator approves them.
- Server: `GET /api/node/songs` lists the songs the server can already play, for Sabiá Studio.
- Settings: the microphone can be turned off for good; nothing listens to it, in single or multiplayer.

## [0.1.10] - 2026-12-07

### Changes

- Sabiá Studio: downloading a song that SpotDL already fetched before reuses the file instead of failing with "did not generate any file"; real errors now show the end of SpotDL's output.

## [0.1.9] - 2026-12-07

### Changes

- Sabiá Studio: the request buttons stay inside the list, a request that cannot be downloaded goes back to the queue instead of failing (and says why, asking to install SpotDL first), the filters of the song list count their own songs, the sound output list can ask for permission to show the devices, and a song downloaded from the Search tab is selected when it arrives.
## [0.1.7] - 2026-12-04

### Changes

- Anyone signed in can report a problem with a song (wrong lyrics, lyrics out of time, bad audio, wrong title, artist or cover) from its details; administrators see every report on the song, can mark it resolved or dismiss it, and can delete a song for good, which removes its file, its processed data and its library entry. Reports are kept in `song-flags.json` in the data folder. Administrators also get a "Flagged songs" list in the profile menu, with the number of open reports, where every report can be resolved or dismissed and its song deleted.
- A separate screen for the TV: "Open screen" in the profile menu opens a window to drag onto the TV or projector. It shows a QR code to join and what plays next, starts the queue by itself when someone picks songs from a phone, and plays each song with only the lyrics, the pitch graph, the title and the stars, going back to the waiting screen when the song ends. Press F for full screen.
- You can choose which sound output plays the music, in Settings of the web app and in Sabiá Studio (a TV over HDMI, a mixer, ...). The choice is kept per browser and follows devices being plugged in or out.
- Sabiá Studio's song list is organised: filters for all, unprocessed, queued, failed and ready songs with their counts, live progress on each row, and every song listed is looked up once in the music catalogue (iTunes) to fill in its names, album, genre and cover when the match is certain.
- Sabiá Studio can fetch new songs with SpotDL: a Search tab looks songs up and downloads the one you pick into your music folder, with its details already filled in, and each server request has a "Download and process" button. SpotDL is installed from the same place as the AI components.
- The playback volumes are now the instrumental and the guide, instead of an overall volume plus the guide: the guide volume no longer depends on the instrumental one.
- Sabiá Studio no longer sends a song whose voice was not separated to the server, since it would have no singing score there; it asks you to use "Separar áudio" first.
- The server now checks a song sent from Studio completely before accepting it, and shows it in the library right away instead of at the next scan.
- The LRCLIB search uses its v2 API and always puts the results with word timing first. A v2 search only describes the results, so the lyrics of the closest ones (up to 8) are then fetched one by one.


## [0.1.6] - 2026-12-03

### Changes

- Studio processes songs the way Nightingale does: separate the voice, take the lyrics from LRCLIB or transcribe, and align the words with the AI. The extra steps added in 0.1.x (locking line starts and ends to the LRC, a second pass for backing vocals and realigning inside the kept line times) are gone.

## [0.1.5] - 2026-12-02

### Fixes

- Enhanced LRC lines whose first word has no timestamp of its own (`[00:08.64]Do <00:08.97>you ...`) no longer lose that first word; it now starts at the line's time.

## [0.1.4] - 2026-12-02

### Features

- Duets now have their own color: lines sung by the second singer are shown in pink, with the two lines of the block one above the other, in the web app, on the Apple TV and in Sabiá Studio's preview.

### Changes

- Sabiá Studio's timeline is now a list of lines with a block for each word, showing its start time. Click a word to select it, hold Shift for a stretch or Cmd/Ctrl for several, double-click to play from it, and nudge the selected words by 0.1 s. The whole song's waveform sits above the lines to jump around, and the line being sung follows the music.

## [0.1.3] - 2026-12-02

### Features

- In Sabiá Studio, a connected server now shows a Send to server button on every finished song, so you can add a song to your server's library without waiting for a request.

### Fixes

- In Sabiá Studio, the confirmation questions (replace the lyrics, reinstall the AI components, link repeated choruses) now wait for your answer, so choosing No really cancels the action.
- Aligning lyrics to a LRC or Enhanced LRC now keeps every word inside its line: when the LRC says where a line ends (a closing timestamp), the last word ends exactly there, and no word spills out of its line's start or end.

## [0.1.2] - 2026-12-02

### Fixes

- In Sabiá Studio, Realign lyrics now times every word from the song's own audio instead of reusing the line times of the lyrics found online, so words no longer drag on or flash by. Shifting the lyrics and realigning still keeps your line times.

## [0.1.1] - 2026-12-02

### Features

- Sabiá Studio, a new desktop app for making karaoke songs on your own computer, with no server or sign-in needed. Pick your music folder, edit each song's cover, name, artist, album and genre (or look the song up in an online music catalogue to fill in the album, genre and cover for you), play, pause and seek with a proper player bar, write or fix lyrics line by line (shift all the lyrics at once when the audio starts later than the lyrics expect, with a suggestion taken from where the voice really starts, add, rename and delete lines and words, or tap along to the music to time each word), label each line as lead, duet or backing voice on separate timeline lanes, save them as Enhanced LRC or Apple Music TTML, keep each line starting exactly where the LRC says (an option), import lyrics from the internet (picking word-by-word timed versions from LRCLIB's Lyricsfile when they exist), from an `.lrc` file or from pasted LRC or Enhanced LRC text, play a song with the lyrics rolling in real time, and fine-tune the timing on a video-editor-style timeline (hold and drag the ruler to scrub through the song like a slider): drag a word to move it, drag its edge to stretch it, select several words to move or stretch them together, rename, split into syllables, merge or remove them, with blocks snapping to neighbouring words, the playhead and where the voice starts, undo and redo, and repeated choruses that can be linked so editing one edits them all. Settings (the gear above the song list) show the program version, check for a newer Studio release and set the AI's transcription model, effort, batch size, voice separator, transcription engine and aligner. Installing the AI components shows a live log and keeps the app locked until it finishes. Sabiá Studio can be built for Windows (run the "Studio (Windows)" workflow) and uses an NVIDIA graphics card through CUDA when one is found, and the panel shows which processor the AI will use. A single Process button separates the voice, takes the lyrics from LRCLIB first (a Lyricsfile with every word timed, then a Lyricsfile or LRC with line times, then plain text) of about the same length and has the local AI place every word inside its line and check it; you can also run just the voice separation, or transcribe from the audio alone, every result stays editable by hand, and finished songs export as `.nge` files for your Sabiá server.
- You can now request songs you don't have yet. In the web app (and on the phone remote) open Request a song, search the music catalogue and send the request, optionally with a YouTube Music or Spotify link as a reference. Administrators approve requests first, and see which Studios are open. A Sabiá Studio connected to your server (Settings → Servidor, with a token from the web app or an administrator's account) shows the waiting requests while it is open: pick your own audio file for one and Studio makes the song and sends it back to the server's library, while the request shows its progress. The song list in Studio now has Fila (what is being processed) and Pedidos (the waiting requests) tabs.
- Lyrics are easier to read: the part already sung now stands out in its own color. In Settings → Playback you can pick a lyrics style (Sabiá, Classic, Neon, Fire or High contrast) or set your own font, colors, effect (outline, glow or shadow), a fade, slide or zoom when the next line appears, and a dark backdrop, with a live preview.
- Sabiá is now available in Brazilian Portuguese. Pick it in Settings → General, or let it follow your browser language.
- Phones can now join the queue from any network, not just your own Wi-Fi: scan the QR, or type the new invite word shown next to it. Put Sabiá behind HTTPS and set its public address first.
- You can now edit a song's title, artist, album, genre and cover from its details panel. Your changes are kept when you refresh metadata, and the original file is never touched.
- Sabiá now has an Apple TV app. Its home screen has a top bar with Início, Buscar, Tocando, Fila and a settings gear. You can browse the server's songs with their covers and play one right away or add it to the queue straight from the TV, without picking who sings. The app plays the queue full screen with an animated background (or the song's own video), karaoke lyrics that fill in word by word in your chosen lyrics style, and the song's cover, name and time in the corner. Between songs it shows what is up next, with the cover and whose turn it is, then counts down. It follows your web settings (lyrics style, background, volumes, auto-continue), keeps the queue in sync with the web app, shows a QR code in the lower corner so phones can join, and is set up from your phone.
- Phones that join the queue now have to choose or create their own profile before adding songs, so every request shows who asked for it.
- Invite codes for joining the queue are now six letters and numbers, like `EX24PW`, easier to read off the TV and type on a phone.
- If you have more than one Apple TV open, the queue panel now lists each one with what it is playing. Every TV has its own name, queue and invite code, and you pick which one to control.
- With an Apple TV selected, the queue panel now controls it: play, pause, skip, seek, master and guide volume, and the background. The browser no longer starts the song itself, and the TV stays awake while the karaoke is on screen.

### Improvements

- Updating a Sabiá server is now a single command: type `update` on the server (as root) and it installs the newest release, checks the download, restarts Sabiá and goes back to the previous version if the new one does not start.

- When LRCLIB's Lyricsfile says which language the lyrics are in, the analyzer uses it instead of detecting the language from the audio, which saves loading the transcription model. Songs with no artist in their tags are now looked up on LRCLIB using the "Artist - Title" in their file name, and a song with an unknown length no longer favours the shortest result.
- Song analysis now looks for lyrics on LRCLIB first and prefers its Lyricsfile (word timing, then line timing), then an LRC, then plain text, only taking versions of about the song's length. Timed lyrics keep the time of every line, so each line's words are aligned inside it, instead of using the first plain-text result.
- Lyrics alignment now uses the Qwen3 forced aligner by default (falling back to the previous one for languages it does not cover), and lines written in brackets or parentheses, such as backing vocals, are aligned a second time against the full mix, since the vocal stem keeps only the lead voice.
- Realigning lyrics now keeps each line inside the time it has in the original LRC (or in your edited lines), so lines no longer start at odd moments. Each word is then placed within its own line.
- Sliders can now be dragged, not just tapped. The phone and the Apple TV panel no longer have an overall volume slider, since the TV's own volume does that; only the guide vocals slider is left.
- The phone page has a fresh look inspired by Discover: tabs for Discover, Search and Queue, shelves of artists and genres with covers, a one-tap add button on every song, a profile button at the top, and a small player bar that opens the playback controls. The Apple TV home now shows shelves of artists, genres and songs too.
- The web app is now just for playing: it no longer analyzes songs, separates vocals, transcribes or aligns lyrics, or installs AI models. Only finished songs show in the library, lyrics can be viewed but not re-made, and the Settings tab, setup wizard and cache buttons for models are gone.

### Fixes

- Separating the voice from the music no longer fails with "No module named 'audioread'" on newly installed AI components.
- Installing the AI components no longer stops when the ffmpeg download is refused (for example "429 Too Many Requests"): if ffmpeg is already installed on your computer, Sabiá uses it.
- On recent versions of macOS, installing the AI components no longer ends with a "dlopen" error when analyzing a song. Macs now get a newer Python; if you already installed the components, open the setup again to rebuild them.

## [0.1.0] - 2026-12-01

First release of Sabiá, a fork of Nightingale 1.4.1 by rzru.

### Features

- The self-hosted web app can now ask people to sign in. Turn it on with `SABIA_AUTH=true`, create the administrator with a one-time code from the server log, and optionally protect accounts with an authenticator app or passkeys. Administrators can add and remove users, each user keeps their own karaoke profiles (the leaderboards stay shared), and existing profiles can be assigned to the right person. The phone queue QR then signs phones in automatically as that user, with access limited to the queue. Each phone picks (or adds) its own profile, and when a queued song starts, its title screen and a short banner name the person who queued it. The guide covers running it behind Nginx Proxy Manager or another reverse proxy.
- Added French as an interface language.
- Playback now has matching sliders for overall volume and guide vocals, plus pickers for microphone, background theme and video flavor, a monitor toggle, and a play/pause button, shown compactly with a single click to reveal the full controls and another to hide them for an uncluttered screen, with Sabiá remembering which of the three you left them in, with keyboard shortcuts shown as key caps beside each control. On touch screens these replace the old block of large on-screen buttons. Your choices carry over to future songs, and overall volume also controls the final score sound.
- Songs now carry a genre, read from file tags or the source library (Jellyfin/Navidrome/Plex) when available. The library sidebar gets a new Genres section, and genre is a filter alongside artist and album.

### Improvements

- Songs started from the queue now show a countdown before they begin (5 seconds by default, adjustable or switchable off under Settings → Playback), and the results screen waits 10 seconds (up from 5) before moving on to the next song automatically.
- A small blue hint now appears on the profile picture and next to “Re-run Setup” for existing installs that should re-run setup to pick up the new analysis optimizations. It disappears for good once setup is run again.
- Playback now requests a screen wake lock while a song is actively playing, so mobile and desktop browsers stop dimming or locking the screen mid-song. The lock releases on pause, on song end, and when the tab is backgrounded, and is re-requested automatically once the tab is visible again while still playing. No effect where the browser doesn't support the Wake Lock API. Check [caniuse](https://caniuse.com/wake-lock) for capabilities.

### Fixes

- The desktop window bar stays visible and usable while the setup wizard or the small-screen sidebar menu is open, and it no longer takes up space over the playback screen.
- The phone queue link now keeps the same address across launches, so a QR code scanned earlier keeps working. A phone that scans a new code is also no longer turned away as "remote link is not valid" because of a cookie left from an earlier code.
- The Python analyzer now stops itself after a few idle minutes instead of staying in memory until Nightingale closes. It also exits with Nightingale, even when a song is still being analyzed or the app closes unexpectedly, so no analyzer process is left behind. A stalled analysis is reported as a failure instead of waiting forever. On Windows this no longer risks stalling a running analysis.
- Apple Silicon Macs now release analyzer memory after each song instead of holding it until Nightingale closes.
- Transcription on machines without an NVIDIA GPU now loads Whisper in 8-bit instead of 32-bit, using about a quarter of the memory and analyzing several times faster.
- The Whisper model and voice-activity detector are now released from the GPU as soon as transcription finishes, so forced alignment no longer runs out of memory and falls back to a slow CPU pass on mid-size GPUs.
- Stem separation now actually uses the NVIDIA GPU on machines with an NVIDIA card, instead of silently falling back to CPU because two ONNX Runtime installs were clobbering each other.

## [1.4.1] - 2026-11-09

### Fixes

- Song titles and other Latin text no longer show a wide gap around typographic quotes and dashes.
- Song covers are visible again in installed desktop builds, where they had been blocked from loading.

## [1.4.0] - 2026-11-06

### Features

- Added an interface language selector with English, German, and Simplified Chinese, plus contributor-friendly translation catalogs for the whole app. The choice is saved with your Nightingale settings, so it follows you to the playback window and self-hosted sessions. Switching language updates every surface, including the separate playback window and later system changes, and counted text follows each language's own plural rules.
- Quickly analyze, play, or queue songs from the song list and card menus.
- Added a full-screen pitch graph with scrolling target notes, stable live pitch tracking, octave guidance, audio-reactive visuals, and color-coded multiplayer trails.
- Added playback scrubbing and controls to jump by one second or one lyric line.
- Added `.nge` song bundles that play directly without unpacking, with clear read-only actions.
- Added `.nge` export for analyzed songs from local folders, Jellyfin, Navidrome, and Plex on desktop and self-hosted web.
- Playback now shows your score as five stars that fill in as you sing, with the score as a plain number beneath them.
- Added a phone queue link: scan the QR code in the sidebar header and control the queue, playback, and playback settings from a phone on the same network.
- The results screen now offers **Auto-continue**, which starts the next queued song after a five-second countdown. Your choice is remembered, so a queue keeps running hands-free.

### Fixes

- The phone now hides the playback transport, seek bar, and settings once the playback window or browser tab closes, instead of leaving controls for a playback that is gone.
- The phone no longer offers **Skip Outro** while the results screen is already showing on the host.
- The analysis status badge now names the lyrics source on its own instead of appending it in parentheses, so long labels no longer spill over the actions column in the song list.
- Session mode now opens browser playback directly so audio can start, and desktop playback windows show cover art while loading.
- Playback now waits for the background, lyrics, and HUD to finish loading before the music starts, with a smooth loading backdrop that stays responsive while playback prepares.
- Multiplayer guest names now number only guest singers, while a single guest is simply labeled **Guest**.
- Singer trails now follow the song's octave from the first note, and singers sharing a room no longer appear in separate octaves.
- The playback score divider now matches the score width instead of the settings block beneath it.
- Seeking backward during playback now rewinds the pitch graph and removes score earned after the new position.
- Microphone monitoring now pauses with playback and toggles without restarting the microphone stream, preventing buffer underrun warning floods.
- Desktop cover thumbnails now load through the authenticated local media server instead of a custom URL scheme that some webviews block as cross-origin.

## [1.3.0] - 2026-10-15

### Features

- Desktop and Playback windows now remember their size and whether they were maximized between launches.
- Added independent **Combine multi-channel** controls for solo and multiplayer scoring, shown when a multi-channel desktop input is available.
- Added custom playback backgrounds from uploaded files or HTTPS links, automatically recognizing supported static image, Nightingale GLSL shader, and silent looping video extensions.
- Added a master volume control to Playback settings.
- Added local multiplayer playback for two to four singers, with per-player microphone and profile selection, editable queue lineups, keyboard and gamepad navigation, live scores, and ranked results.
- Multiplayer setup now lets each player choose a color used in the playback HUD, pitch graph, and results.
- Multiplayer setup now remembers player profile and microphone assignments in app settings and closes after starting playback.
- **Rescan library** now also picks up analyses that another machine left in a shared cache folder: songs already in the library whose stems and transcript exist in the cache are marked ready without re-running analysis, and a toast summarizes how many were updated.
- The lyrics editor pre-fills from a `.lrc` / `.elrc` file next to a local song's audio when the song has no lyrics yet, and offers a **Use local .lrc** action otherwise; nothing is written until Save.
- Added the ability to toggle the display of romanized lyrics for CJK languages in Settings.
- Added a **Folders** section to the sidebar for local folder libraries: it keeps the library's subfolder hierarchy, subfolders open and close with their chevron (or by selecting the folder again), and selecting a folder shows its songs and those of its subfolders.
- Lyrics can carry a note above any word with `{word|note}` in the lyrics editor, in every language: it replaces the automatic reading (romaji, pinyin, Jyutping, romanization) of the characters it covers or adds one (e.g. `{君|kimi}`, `{行|háng}`, `{colour|color}`). For Japanese, a kana note (`{彷徨|さまよ}って`) also guides alignment.
- Line-timed LRC can now guide alignment: the lyrics editor's new **Align words** timing keeps each line's LRC timing and has the AI time only the words inside it, so one misheard passage can no longer shift the rest of the song. Each word stays lit until the next one starts and a line stays on screen until its LRC end, unless the singing stops for a long pause.

### Improvements

- Albums now appear beneath expandable artists in the sidebar, while both artist and album rows remain selectable.
- Desktop IPC and self-hosted HTTP commands now use one shared backend dispatcher, keeping command behavior and validation consistent across both runtimes.
- Migrated library persistence from handwritten runtime SQL to Diesel's typed SQLite query builder without changing existing databases or library behavior.
- Playback queue songs can now be reordered by dragging or with Alt+Arrow keys.
- The playback screen now shows the song's cover art, title, and artist on a loading screen while audio is still downloading/decoding, instead of a blank/shader background.
- The lyrics editor shows the LRC timing syntax (`[mm:ss.xx]` per line, `<mm:ss.xx>` per word) under the text box.

### Fixes

- Desktop drag-resizing no longer performs macOS window queries or renderer IPC; dimensions are captured from native resize events and persisted when the window closes.
- Audio-reactive backgrounds in multiplayer now respond to the merged microphone waveform from every player instead of only Player 1.
- Self-hosted web mode now requests microphone permission before enumerating inputs, so browsers expose the available devices.
- Closing the main desktop window now exits after its native webview is destroyed, preventing a lingering event loop and WebView2 window-class cleanup errors.
- Fixed the Docker image's frontend build by matching the Node 22 and pnpm 11 versions that `client/package.json` requires.
- Whisper now falls back to CPU when CTranslate2 has no CUDA support (for example the CPU-only aarch64 wheels), instead of failing analysis.
- Multiplayer setup now retains a remembered microphone assignment when that device is disconnected, so it can be restored when it returns.
- Multiplayer channels on the same audio interface now share one hardware input stream, preventing duplicate device opens and buffer underruns while reporting stream startup failures instead of silently reusing a stopped worker.
- Playback windows now restore their saved size and maximized state without delaying their appearance.
- Updated desktop microphone capture to CPAL 0.18.2, which fixes Windows ASIO device enumeration and stream creation from worker threads.
- Song details now open without re-rendering every loaded song or initializing multiplayer devices.
- Song selections now remain active while searching and after clearing the search field.
- Song search is now case- and accent-insensitive for Unicode metadata and paths.
- Stems, source videos, and background videos now play when the songs or videos cache has been moved to a separate folder (for example a network share): the desktop and self-hosted media servers only allowed files under the data folder and library folder, so a relocated cache failed with "Failed to fetch instrumental: 404".
- Analysis status sorting now orders ready songs by the transcript source shown in their status badge.
- Japanese romaji now reads kanji in sentence context (彷徨って → samayotte, 君 → kimi instead of hōkō / kun), romanizes the particles は / へ as wa / e, handles small っ across word boundaries, treats half-width spaces as word breaks (街 家 → machi ie, not machi ka), and fixes fixed words the dictionary splits or lacks (三日月, 駆く). Readings for display and alignment come from the same contextual kana.
- Lyrics now follow the song at a changed tempo after the lyrics were edited or re-aligned: the tempo-scaled lyric timings are rebuilt when missing instead of falling back to the original-speed timings.
- Qwen lyrics alignment no longer shifts words onto the wrong lines after a token that spans two lyric lines (金の塔 / 北の丘 aligned as "塔北").
- Lyrics alignment no longer keeps a word highlighted through instrumental breaks or long pauses: words stretched over a vocal silence are trimmed to their sung part.

## [1.2.0] - 2026-09-02

### Features

- Added a playback queue to the song browser with a queue count, compact next-up sidebar, per-song removal, confirmed queue clearing, and keyboard and gamepad navigation.
- Added Session playback mode, which opens playback in a dedicated desktop window or browser tab while the menu remains available for live queue management.
- Playback settings now have a dedicated tab with a proportional live preview, lyric placement controls, and 50–250% lyric and pitch-graph scaling (100% by default).
- Added bulk song actions and a Refresh Metadata action for reloading metadata from the library source.
- Queued or in-progress song analysis can now be cancelled per song or in bulk across filtered songs.
- Added compact sortable song-table headers with persisted multi-level priorities, immediate list reordering, displayed-duration tie-breaking, and stable duplicate-file rendering.

### Improvements

- Source setup now warns that changing the data source clears the current library and its analysis state, with confirmation before choosing a replacement folder.
- Leaderboard entries now show when each score was achieved beneath the profile name.
- Long gaps between lyric lines now show a compact countdown beneath the song details, while the circular three-second countdown bubble stays beside the lyric line as the next line approaches. The next lyric block is no longer previewed across an instrumental break.
- Changed "AI generated" to "AI transcribed" in the song list.
- Added Windows ASIO microphone support and a microphone recording/playback test in Settings.
- Analyzer setup now installs the released `transformers` 5.13+ package instead of cloning a pinned Git commit.

### Fixes

- Analyzer setup now keeps WhisperX on a release compatible with `transformers` 5, preventing Windows lyrics analysis failures in pyannote.
- Video files now use audio-stream title metadata, preventing subtitle titles from replacing song names.
- The lyrics editor now allows re-aligning analyzed songs without requiring a lyrics change.
- Empty transcription results now finish without attempting forced alignment.

### Documentation

- Updated the website and user guide for the v1.2.0 queue, Session mode, playback customization, bulk library actions, and multi-level sorting.

## [1.1.0] - 2026-08-14

### Features

- Leaderboards — open a global top-10 ranking across every profile and song from the profile menu, or open a song-specific leaderboard to compare each profile's personal best. Scored songs expose the per-song board directly from their details panel.
- Personal-best ratings — song cards, table rows, and song details now show the active profile's best score as a five-star rating, with the exact score available on hover.

### Improvements

- Instant key and tempo controls — stepper changes are now staged immediately, then prepared together when playback starts. The Play button shows preparation progress and enters playback only after the adjusted audio is ready.
- Prebuilt Docker distribution — release tooling can publish multi-architecture CPU images and CUDA images to Docker Hub and GHCR. The Docker quick start now uses the published image, a persistent named data volume, and host port `64448`, while local builds remain supported.
- Theme-aware scrollbars — scrollable app surfaces now use compact scrollbar colors that follow the active light or dark theme.

### Fixes

- Setup errors now wrap and scroll within the modal instead of overflowing the dialog.
- UVR stem separation now converts source audio to WAV before loading it, preventing failures on input formats the separator cannot read directly.

## [1.0.0] - 2026-07-25

🎉 **Nightingale 1.0 is here!** Reaching this milestone means a great deal to me. I'm incredibly proud of the app Nightingale has become and grateful to everyone who has tried it, shared feedback, reported issues, contributed, or simply cheered the project on. Thank you for being part of the journey — I hope you enjoy this release as much as I've enjoyed building it.

### Features

- Provide your own lyrics — paste timed **LRC / Enhanced LRC** to skip transcription (optionally skipping stem separation to play over the original mix), or plain lyrics to run alignment. Available on un-analyzed songs via a new **Provide LRC** action and in the existing lyrics editor; LRCLIB matches now include plain-text results. No-stems songs still detect key for key/tempo shifts, hide the guide control, and score pitch against the original mix (flagged as less accurate).
- Plex Media Server provider — authorize through Plex's hosted PIN flow with account server discovery, or connect a LAN-only PMS directly with its URL and token. Choose one or more music libraries; Nightingale syncs their tracks and associated playable clips, metadata, covers, and read-only audio playlists. Playback and analysis lazily cache original media, video uses the authenticated range proxy, and every normal provider request goes directly to the selected PMS rather than app.plex.tv. Tokens are encrypted at rest and never placed in frontend media URLs.
- Playlist browsing — open existing Plex, Jellyfin, Navidrome, `.m3u`, `.m3u8`, and `.pls` playlists from the sidebar.

### Improvements

- Redesigned song browser — switch between a compact table and an artwork-first grid, scan clearer status and metadata at a glance, and select a song to open a dedicated details sidebar before playback. The sidebar brings the cover, analysis state, key/tempo controls, lyrics and language tools, analysis actions, and Play button into one focused view.
- Jellyfin library selection — choose which Jellyfin music libraries Nightingale syncs instead of importing every library.
- Analysis queue navigation — Quick Filters now includes a **Queued** view that shows the active track first followed by pending tracks in queue order. Sidebar counts use one compact segmented badge for total, queued, analysing, and analysed tracks, with matching status colors on song cards.
- Song list filtering — the responsive top toolbar can filter songs by analysis status and transcript type (**Generated**, **AI Aligned**, or **LRC**). Filters combine with search and sidebar selections, and **Analyze all** now respects the complete filtered view.

## [0.9.0] - 2026-07-06

### Features

- Docker support for self-hosted web mode — a multi-stage [`docker/Dockerfile`](docker/Dockerfile) and [`docker/compose.yaml`](docker/compose.yaml) build the `server` binary (with the React bundle embedded) into a container that runs without the systemd/Caddy/Avahi installer. The same Dockerfile produces both a CPU image (`debian:bookworm-slim`) and a CUDA/GPU image (via `--build-arg RUNTIME_BASE=nvidia/cuda:...` plus the NVIDIA Container Toolkit). The ML toolchain still bootstraps on first launch into the mounted `/data` volume, so the image stays small and dependencies persist across recreates. The data folder is fixed to `/data` (the setup wizard skips the data-folder step) and the music library follows a `/songs` convention via a new `NIGHTINGALE_LIBRARY_PATH` env var (defaulted in the image) — mount your music at `/songs` and Nightingale pins a folder source there on startup and hides the in-app source pickers, so nothing needs typing in the browser. Mic scoring still needs a TLS reverse proxy for a secure context. See [docs/docker](https://nightingale.cafe/docs/docker.html).
- Cantonese (`yue`) lyric support — Cantonese now joins Japanese, Mandarin, and Korean as a first-class CJK language. It rides the same per-character forced-alignment path as Mandarin (reusing the Chinese wav2vec2 model and jieba tokenization, since Cantonese is written in the same Han characters), works with the Qwen alignment backend, and shows [Jyutping](https://github.com/CanCLID/ToJyutping) romanized readings above each token. The per-song language override now lists **Mandarin** and **Cantonese** separately (the former "Chinese" label). Existing installs should re-run setup so the new Cantonese romanization dependency is installed.
- Experimental CTC forced-alignment backend — **Settings → Analysis → Forced alignment** can now use torchaudio's `forced_align` C++/CUDA kernel instead of WhisperX's pure-Python Viterbi. It computes each word's start/end points with a different algorithm, and is much faster on CUDA GPUs and Apple Silicon (where WhisperX alignment runs on the CPU). It also speeds up LRCLIB lyrics alignment and automatically falls back to WhisperX on error. Defaults to WhisperX, so existing behavior is unchanged unless you opt in.
- Experimental Qwen forced-alignment backend — **Settings → Analysis → Forced alignment** can also use [Qwen3-ForcedAligner-0.6B](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B-hf), a non-autoregressive model that timestamps every token in one forward pass from audio + transcript (no wav2vec2, no phonetic step). It's fast and covers 11 languages, runs on CUDA and Apple Silicon MPS (as well as CPU), and falls back to WhisperX for unsupported languages, over-length audio, or any error. Timing quality varies song to song, but it can do better on CJK. Defaults to WhisperX, so existing behavior is unchanged unless you opt in. Existing installs should re-run setup so the new Qwen dependencies are installed.
- Adjustable vocal-detection sensitivity — **Settings → Analysis → Vocal detection sensitivity** exposes the RMS threshold that decides where a song's vocals start and end. Lower it when quiet intros, outros, or soft singing get trimmed; raise it to cut more silence. Defaults to 15%, matching previous behavior.

### Improvements

- Clearer analysis settings — the vocal separator, transcription model, and alignment model options now have plain-language descriptions explaining what each choice actually changes.
- Smoother lyrics display across short pauses — a finished line now stays on screen with its already-sung word colors until the next line's lead-in begins, instead of vanishing the moment it ends. Longer gaps still show the countdown as before.

### Fixes

- Fixed Settings page focus rings: tabs, buttons, and the beam/batch number pickers no longer show clipped borders or a brief shrink flicker on hover. The page now uses the same focus-ring style as the rest of the app (removing the `ring-offset` that got clipped by the scroll containers) and the number pickers have room for the ring.

## [0.8.0] - 2026-06-08

### Highlights

- Flexible cache folders — cache, video, model, and vendor directories can be separated from the main data folder, with guarded migration of existing contents.
- Auto-analysis — when enabled, scans queue newly discovered unanalyzed songs automatically.
- Playback polish — touch devices get on-screen playback controls, lyrics can be placed top/center/bottom and left/center/right, and the menu/playback UI adapts better to small screens.

### Improvements

- Settings moved from a modal into a dedicated page, keeping the existing controls easier to browse and navigate.

## [0.7.2] - 2026-05-28

### Highlights

- Donations — Nightingale is open-source, free, and built by one person. You can now support development with recurring monthly backing on [Patreon](https://www.patreon.com/cw/nightingalekaraoke) or a one-off tip on [Ko-fi](https://ko-fi.com/nightingalekaraoke). A new **Donate** entry under the sidebar avatar (heart icon) opens a dialog with both options. Until it's opened once, the avatar shows a pink badge — the existing green update dot still takes priority. The marketing site also gained a matching `Support Nightingale` section and `Donate` nav link.

## [0.7.1] - 2026-05-27

### Fixes

- Folder libraries now detect `.opus` audio files and serve them with an Ogg audio MIME type for browser playback.
- Changing a song's language can now realign existing lyrics without forcing a fresh transcription, and the selected language is preserved for the alignment pass.
- Edited lyrics keep the song's previous language hint when re-running alignment, avoiding accidental language resets.
- The self-hosted update/install command no longer pipes the installer through `sudo`, matching the script's own privilege handling.

### Improvements

- Polished the language-selection dialog with explicit force-transcribe vs realign choices and controlled selection state.
- Tightened the library sidebar scroll/layout behavior around the main navigation list.

## [0.7.0] - 2026-05-20

### Highlights

- Self-hosted web mode (v1) — Nightingale now ships a second binary, `server`, that runs the same app over HTTP on a Linux box on the LAN. The React bundle is embedded into the binary via `rust-embed`, browsers on phones/laptops/tablets/TVs all open the app at `http://<hostname>.local`. A one-shot `scripts/install.sh` drops a systemd unit, a Caddy front-door (HTTP on `:80`, opt-in HTTPS via Caddy's local CA on `:443` for mic capture), and an avahi advertisement onto the host so it's reachable without DNS. See [docs/self-hosted](https://nightingale.cafe/docs/self-hosted.html).
- Jellyfin media provider — connect the library to a Jellyfin server from the sidebar. Items are scanned via paginated `GET /Items` with `SortName` for stable enumeration; bytes are downloaded lazily on first analysis into `cache/sources/<file_hash>.<container>` and rekeyed to a true Blake3 hash, so the rest of the karaoke pipeline (stems, transcription, shifts) behaves identically to a folder library.
- Navidrome / Subsonic media provider — same shape as Jellyfin, but talking the [Subsonic API](http://www.subsonic.org/pages/api.jsp). Audio-only (Navidrome doesn't serve video). Auth uses per-call `MD5(password + salt)` tokens; the password is encrypted at rest in `config.json`.
- Lyrics editor with LRCLIB browser — every song now has an "Edit lyrics" entry that opens an editor seeded with the current transcript. When LRCLIB returns multiple candidate matches, a second tab lets you carousel through them and apply one with a single click. Saving re-runs alignment with your edits, so timing stays accurate.
- Sidebar restructure — Library actions (folder picker, Jellyfin/Navidrome connect, rescan), cache actions (clear all / videos / models), and the theme toggle moved out of the avatar dropdown into dedicated clusters. The Library row exposes its source buttons inline with live status badges (green/grey/amber) and tooltips showing the reachable hostname or the connection error. The avatar dropdown is now Profile / Settings / Update / About / Exit / Re-run Setup.

### Improvements

- Persistent scroll — sidebar and song-list scroll positions are preserved when navigating away and back, via a new `usePersistentScroll` hook keyed by panel id.
- Higher-contrast sidebar surfaces — various sidebar/menu surfaces had their contrast bumped after the cluster restructure, mostly for the badges and the focused/hovered ring states.
- `app-core` crate extraction — all cross-runtime logic (config, scanner, library DB, vendor bootstrap, sources, secrets, media server) was lifted out of `client/src-tauri` into a new `app-core` crate consumed by both the Tauri desktop client and the new self-hosted `server`. Drops a chunk of duplicated code and removes the few client/server divergences that had crept in.
- `library_db` modularization — the single 1k-line `library_db.rs` was split into `connection`, `migrations`, `queries`, `songs`, `analysis_queue`, `remote`, and `rebase`. Remote-source helpers live in `library_db::remote` so Jellyfin/Navidrome share the prune/upsert plumbing.
- Single-focus refactor — `use-menu-nav.ts` was split into `menu-nav/{use-menu-nav-input, use-menu-nav-refs, use-mouse-menu-focus, use-nav-lock, use-scroll-to-song, use-tab-panel-switch}`. Resolves a pile of edge cases where focus could land in two panels at once or get stuck after dialog dismissal.
- `mic_mirroring` → `mic_monitoring` — the setting and its config keys are renamed (`mic_monitoring`, `mic_monitor_gain`, `mic_active`). Older configs with `mic_mirroring` / `mic_mirror_gain` are read transparently via serde aliases and rewritten under the new names on next save. Existing UI hotkeys (`R` to toggle, etc.) are unchanged.

### Documentation

- New [Self-Hosted Web Mode](https://nightingale.cafe/docs/self-hosted.html) page with the full install / HTTPS / firewall / co-existing-with-your-own-Caddy story.
- New [Library Sources](https://nightingale.cafe/docs/library-sources.html) page covering the Folder / Jellyfin / Navidrome options and the at-rest credential envelope.
- Updated [Lyrics & Transcription](https://nightingale.cafe/docs/lyrics.html) page with a section on the in-app lyrics editor and the LRCLIB candidate browser.
- Updated [Configuration](https://nightingale.cafe/docs/configuration.html) page with the new `library_source` key and the `mic_monitor_gain` rename.

## [0.6.0] - 2026-05-10

### Highlights

- CJK lyric support — Japanese, Chinese, and Korean songs now go through a per-character forced-alignment path with romanized readings (Hepburn / pinyin / Revised Romanization) shown above each token. Japanese uses a hiragana-vocab wav2vec2 model fed through fugashi, which sidesteps the dense kanji vocabulary and matches natural speech far better than the default checkpoint.
- Parakeet v3 ASR (experimental) — alternative to Whisper for ~25 European languages. NeMo on CUDA, ONNX Runtime on CPU and Apple Silicon. Switchable from Settings → Analysis. Falls back to Whisper automatically if Parakeet returns no usable words.
- UltraStar Deluxe songs (experimental) — drop USDX bundles (.txt or .usdx plus sibling audio/vocals/instrumental/video) into your library and play them with their built-in pitch and lyric data. No analyzer pass needed; stem separation is skipped entirely when #VOCALS and #INSTRUMENTAL are provided. See [docs/usdx](https://nightingale.cafe/docs/usdx.html).
- Audio-reactive shader backgrounds — the 5-shader lineup is now 10 (Plasma, Waves, Nebula, Starfield, Sonar, Voronoi, Vortex, Metaballs, Spectrum, Oscilloscope) and they all react to your microphone input in real time when the mic is enabled.
- Persistent analyzer server — the Python analyzer is now a long-lived process talking to the app over a token-authenticated loopback TCP socket using NDJSON.
- In-app updater (macOS and Windows) — Nightingale now checks for new releases and can download and install updates from inside the app. A new **Update** entry lives in the sidebar actions menu, with progress reporting and a one-click relaunch when the install finishes. Linux still ships the menu entry but opens the GitHub Releases page since the updater plugin isn't compiled in for Linux builds.

### Improvements

- Mic monitor gain slider — the live mic-mirror volume is now a 0–200% slider in Settings, replacing the previous fixed level.
- Cleaner client architecture — playback state lives in dedicated React contexts (transport, transcript, mic, theme) instead of being prop-drilled through playback-inner. The shader visualizer was also extracted from the old monolithic video-background component.
- Pitch and reactive analysis moved to the client — both run in TypeScript over raw PCM samples streamed from Tauri, dropping a chunk of native code and making them easier to tune.
- Single GPU model at a time — Whisper, Parakeet, the alignment model, and the stem separator are now loaded one at a time and freed between stages, lowering peak VRAM and reducing OOMs on smaller GPUs.
- Alignment robustness — several edge cases in the WhisperX alignment path were fixed, including better handling of silence-bounded segments and tokens that fall outside the model vocab.

### Fixes

- Various typo and copy fixes in playback UI strings.

### Documentation

- New [UltraStar Deluxe](https://nightingale.cafe/docs/usdx.html) docs page covering detection, supported tags, the BPM/GAP timing model, and limitations.
- Expanded [Lyrics & Transcription](https://nightingale.cafe/docs/lyrics.html) docs with ASR engine selection and a CJK languages section.
- Updated [Backgrounds](https://nightingale.cafe/docs/backgrounds.html), [Configuration](https://nightingale.cafe/docs/configuration.html), and [How It Works](https://nightingale.cafe/docs/how-it-works.html) pages.

## [0.5.0] - 2026-04-06

Initial public release tracked in this changelog. See the
[v0.5.0 release notes](https://github.com/rzru/nightingale/releases/tag/v0.5.0)
on GitHub for the full artifact list.
