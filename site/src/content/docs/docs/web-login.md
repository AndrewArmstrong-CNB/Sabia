---
title: Web login and reverse proxy
---

By default the self-hosted server answers its whole API to anything that can reach its port. Turn on the built-in login when the server is reachable from more than a trusted home network, for example through a reverse proxy such as Nginx Proxy Manager.

Login is **off unless you enable it**.

## Turn it on

Set these on the server (`.env`, Docker `environment:`, or flags):

| Variable | Purpose |
| --- | --- |
| `SABIA_AUTH=true` | Require a login for the web app, commands, media, and the live WebSocket. |
| `SABIA_PUBLIC_URL` | The address people type in the browser, such as `https://karaoke.example.com`. Passkeys are tied to its hostname, and the session cookie is marked `Secure` when it starts with `https://`. |
| `SABIA_TRUSTED_PROXIES` | Comma-separated IPs or CIDRs of your reverse proxy, such as `172.18.0.0/16`. Only these addresses are believed when they send `X-Forwarded-For`, `X-Forwarded-Proto`, and `X-Forwarded-Host`. |

Without `SABIA_TRUSTED_PROXIES`, forwarded headers are ignored, so every visitor looks like it comes from the proxy. Failed-login limits then count all users together and the cookie is not marked `Secure`.

## First start

While no account exists, the server logs a one-time **setup code**:

```bash
docker logs sabia 2>&1 | grep "setup code"
```

Open the app, enter the code, and choose the administrator username and password (at least 10 characters). Only someone who can read the server log can create the first account.

The administrator adds more people under **Settings → General → Account and security → Users**. Every signed-in user can use the whole app; only administrators manage users.

## Profiles

With login on, every karaoke profile belongs to one user. People create, switch to, and delete only their own profiles, and each person has their own active profile. Scores and leaderboards stay shared, so everyone still sees everyone's results.

Profiles that existed before you turned login on have no owner and stay hidden. An administrator assigns them in **Account and security → Users → Profiles**; choosing **Unassigned** hides one again. Removing a user leaves their profiles unassigned.

## Phones and the queue QR

When you are signed in, the queue QR code (the one that opens the phone queue page) carries a pairing code. A phone that scans it is signed in as you automatically, so it never sees the login screen. Several phones can scan the same code.

A paired phone gets a limited session: the queue, playback controls, and album art. It cannot change settings, manage accounts, or open the full app. The session lasts 24 hours after its last use. The code in the QR expires after 30 minutes and is refreshed on screen, so a photo of an old QR stops working.

On the phone page, each phone chooses its own profile from the profiles of the user who showed the QR, or adds a new one there. The choice belongs to that phone, so friends sharing one QR do not overwrite each other. Songs a phone adds to the queue are credited to its profile, and when the song starts, the title screen and a short banner show who queued it.

### From any network

The QR points at `SABIA_PUBLIC_URL` when you set it, so a phone on mobile data or any other Wi-Fi can join as long as that address is reachable from the internet. Put Sabiá behind a reverse proxy with **HTTPS** (see below), set `SABIA_PUBLIC_URL` to the `https://` address, and list the proxy in `SABIA_TRUSTED_PROXIES`. Without HTTPS the pairing code and the phone's session travel in the clear, so do not expose a server over plain HTTP.

### Invite word

Next to the QR, the dialog shows an **invite word**, such as `lite-pusu-fafu`. It is the same code the QR carries, written so it can be typed. On the phone, open the server address (the QR dialog shows it), choose **Join with invite** on the sign-in page, and type the word. Capital letters, spaces, and hyphens do not matter.

The invite expires with the QR after 30 minutes and gives the same limited phone session. Wrong guesses are limited per client address: five failures lock that address out for 15 minutes, which also holds when many people share one proxy that is not listed in `SABIA_TRUSTED_PROXIES`. Anyone who can see the QR or the word can join the queue as you until the code expires, so show it only to people you trust.

## Second factor and passkeys

Both are optional and set up per user in **Account and security**:

- **Authenticator app (TOTP)** — add the key to any authenticator app and confirm with a code. After the password, the login asks for the 6-digit code. Each code works once.
- **Passkeys** — register a device or security key. A passkey can be used as the second step after the password, or on its own: type your username and choose **Use a passkey**.

Passkeys need a browser that supports them and an `https://` address (or `localhost`). Register them from the same public address you sign in with; a passkey made on one hostname does not work on another.

## Nginx Proxy Manager

1. **Hosts → Proxy Hosts → Add Proxy Host**.
2. Domain name: your public name. Scheme: `http`. Forward hostname/IP: the Sabiá container (or host) and its port, `64448` for the Compose example.
3. Turn on **Websockets Support**. The playback screen and live updates need it.
4. On the **SSL** tab, request a certificate and turn on **Force SSL**.
5. Set `SABIA_PUBLIC_URL` to the same `https://` address.
6. Set `SABIA_TRUSTED_PROXIES` to the proxy's address as Sabiá sees it. In Docker, put both containers on one network and use that network's subnet (`docker network inspect <network>`). Keep the range as small as you can.
7. Optional, for large background uploads: add `client_max_body_size 100m;` under **Advanced → Custom Nginx Configuration**.

Nginx Proxy Manager already sends `Host`, `X-Forwarded-For`, and `X-Forwarded-Proto`. Caddy and Traefik forward the same headers by default.

Do not also publish the container port to the internet: anything that reaches it directly skips the proxy. Bind it to the proxy network only.

## What it protects

- Sessions use an `HttpOnly`, `SameSite=Strict` cookie and last seven days since last use. They end when the server restarts.
- Five failed attempts from one address, or against one username, lock further attempts for 15 minutes.
- Requests from another website (a mismatched `Origin`) are refused, including WebSocket connections.
- Passwords are stored as Argon2id hashes. Accounts live in `auth.json` inside the data folder, readable by the server's user only. Authenticator secrets in that file are not encrypted, so treat the data folder like any credential store.

With login enabled, phones get in only through the pairing QR above.
