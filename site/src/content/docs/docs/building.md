---
title: Building from Source
---

## Prerequisites

| Tool | Version |
|---|---|
| Rust | 1.94.1 (pinned by `rust-toolchain.toml`) |
| Node.js | 22.12+ |
| pnpm | 11.2.2 |
| Linux only | `libssl-dev` |

## Development

```bash
git clone <repo-url> sabia
cd sabia
pnpm --dir client install --frozen-lockfile
cargo run -p server
pnpm --dir client dev
```

`cargo run -p server` starts the API on `http://localhost:8080`. `pnpm --dir client dev` serves the React frontend with hot reload on `http://localhost:1420` and proxies `/api`, `/media`, and `/ws` to the server.

## Release Build

```bash
pnpm --dir client build
cargo build --release -p server
```

The frontend bundle is embedded into the server binary, so build it first. The result is a single `target/release/server` executable.

## Re-running Setup

If something goes wrong with the vendor environment, you can force a fresh setup from the sidebar actions menu inside the app by selecting **Re-run Setup**.
