# Sabiá for Apple TV

The Apple TV display app. See the [main README](../README.md#apple-tv-tvos) for what it does.

It is a SwiftUI app for tvOS 17 or later (Liquid Glass on tvOS 26, with a fallback before it). The Xcode project is generated from `project.yml` with [XcodeGen](https://github.com/yonaskolb/XcodeGen) and is not committed.

## Build

```bash
xcodegen
open Sabia.xcodeproj
```

Pick an Apple TV simulator or device and run. The app needs a Sabiá server on the local network.

## How it talks to the server

- It signs in with the server address, user and password it receives from a phone (or typed on the TV), and keeps them in the Keychain.
- Every request carries an `X-Sabia-Tv` header and the live socket uses `?tv=`, so each Apple TV has its own queue, name and invite code.
- It plays the queue itself and publishes status, progress and options, so phones and the webapp can control it. It re-reads the web settings every 10 seconds.

## Sources

| File | What it holds |
| --- | --- |
| `Api.swift` | Server client, sign-in and Keychain |
| `Host.swift` | Playback, queue and the state published to the server |
| `Display.swift`, `Shaders.metal` | The karaoke screen, lyrics and animated background |
| `Shell.swift`, `Library.swift`, `Views.swift` | Home, shelves, search, queue and settings |
| `AudioSync.swift` | The delay of each sound output and the screen that measures it with the iPhone's microphone |
| `Pairing.swift` | The first-time setup page served to the phone |
| `Theme.swift`, `Models.swift`, `SabiaApp.swift` | Look, data types and entry point |
| `Assets.xcassets` | App icon, in two layers, and top shelf image |
