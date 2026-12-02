# Contributing to Sabiá

Sabiá is based on [Nightingale](https://github.com/rzru/nightingale) by rzru and
its contributors, and is distributed under the same GPL-3.0 license (see
[NOTICE.md](NOTICE.md)). This project is maintained independently; the
discussion-first process described in Nightingale's own contributing guide
applies to that project, not to this one.

## Changes

1. Open an issue describing the problem or feature before starting larger work.
2. Branch from the default branch and keep each change focused.
3. Run the checks for the part you changed before pushing:
   - Webapp, server or Rust core: `pnpm --dir client format` and `pnpm --dir client quality`.
   - Studio: `pnpm --dir studio format` and `pnpm --dir studio quality`.
   - Apple TV app: build it in Xcode (`cd tvos && xcodegen`); it has no automated checks.
4. Add a short, user-facing entry under `[Unreleased]` in `CHANGELOG.md` when the
   change affects behavior.

The repository holds three apps and one server: the webapp (`client/`), the Apple
TV app (`tvos/`), Studio (`studio/`) and the shared Rust core (`app-core/`,
`app-api/`). The [README](README.md) describes each.

## Upstream

Fixes in code that Sabiá still shares with Nightingale are worth sending there, following its
[contributing guide](https://github.com/rzru/nightingale/blob/master/CONTRIBUTING.md).
