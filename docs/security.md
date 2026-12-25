# Security and remote access

The server works like a home router. One password, chosen on the first visit, protects the website. Programs and displays use tokens instead and never see the password.

- [First visit](#first-visit)
- [Signing in](#signing-in)
- [Tokens for programs](#tokens-for-programs)
- [What each address requires](#what-each-address-requires)
- [What is stored](#what-is-stored)
- [Built-in protection](#built-in-protection)
- [Reaching it from outside your network](#reaching-it-from-outside-your-network)

## First visit

Before password setup, the administrative pages require a setup code. A configured `QUOTA_TOKEN` already grants machine access. Keep it private.

Choosing the password needs a one-time **setup code** such as `ABCD-EFGH`. The server prints it when it starts (Docker: `docker compose logs`). Anyone who can read the server logs may see the code. Restrict log access. Wrong codes count like wrong passwords.

The password has at least 8 characters. It is stored as a salted scrypt hash in `data/auth.json`.

- **To change it**, use the current one in the browser.
- **If you forgot it**, stop the server, delete `data/auth.json`, and start it again. You then choose a new one with a new setup code. Settings and keys stay.
- **If the file is damaged**, the server does not reopen the set-up. Sign-in answers with an error that says to restore or delete the file.

## Signing in

Signing in sets a cookie that scripts in the page cannot read (`HttpOnly; SameSite=Strict`, and `Secure` over HTTPS). A session ends after 7 days without use. Sessions are kept in memory, so restarting the server signs everyone out.

**Stay signed in** decides whether the cookie outlives the browser window. Changing the password ends all other sessions, and you can sign out everywhere at once.

## Tokens for programs

Both are optional and can only be set in the environment, not in Settings. Programs send them in the `X-Quota-Token` header.

| Token | What it allows | Who uses it |
| --- | --- | --- |
| `QUOTA_TOKEN` | Everything a signed-in person can do, apart from changing the password | Your scripts and scheduled jobs |
| `DEVICE_TOKEN` | Reading the numbers | The CYD, OBS and monitors |

Without a `DEVICE_TOKEN`, anyone on your network can read the numbers. That is the default, and what a new CYD expects. When you set one, enter it in the CYD's setup page as well, and in [OBS](overlay.md#with-a-device-token). A signed-in browser does not need it.

Tokens are only accepted in the header, never in an address, because addresses end up in logs and browser history. To test one:

```bash
curl -H "X-Quota-Token: $DEVICE_TOKEN" http://127.0.0.1:43127/api/snapshot
```

A [reporter](reporters.md) has its own kind of token, made in Settings. It can send Antigravity readings and nothing else.

## What each address requires

| Address | Requires |
| --- | --- |
| Every change: `/api/config` with `/secrets` and `/backup`, `/api/ingest`, `POST /api/collect`, `/api/alerts/test` | A session **or** `QUOTA_TOKEN` |
| `GET /api/config`, `GET /api/config/backup`, `GET /api/alerts` | A session **or** `QUOTA_TOKEN` |
| `/api/reporters`, `/api/reporters/retry` | A session **or** `QUOTA_TOKEN` |
| `/api/firmware`, `/api/firmware/arm` | A session **or** `QUOTA_TOKEN`. Arming also needs the board's OTA password |
| `/api/auth/password` | A session and the current password. Wrong ones count toward the sign-in lockout |
| `/api/auth/logout-all` | A session **or** `QUOTA_TOKEN` |
| `POST /api/readings` | A reporter's own token in `X-Reporter-Token`. No other access works here |
| `GET /api/history`, `/api/snapshot`, `GET /api/collect` and provider details in health | A session, `QUOTA_TOKEN` or `DEVICE_TOKEN`. Never open: months of readings show when you are at your desk |
| Aggregate `GET /api/health` | Nothing, unless `DEVICE_TOKEN` is set. Then a session, that token or `QUOTA_TOKEN` |
| `GET /api/device`, `GET /api/firmware/image` | Nothing, unless `DEVICE_TOKEN` is set. Then that token or `QUOTA_TOKEN` |
| `/display` | No password. It reads `/api/device` like the CYD. With `DEVICE_TOKEN` set, it uses the browser's session |
| `/reporter.mjs` | Nothing. It is the public script from this project and holds no secret |

## What is stored

Provider keys stay on the server, in `secrets.json` or the environment, and are sent only to their own provider. Settings shows whether a key is saved, never the key. The CYD's firmware contains none.

> A copy of the data folder contains your keys and password hash. Protect it like the keys. [The settings backup](backup.md#your-settings) contains neither.

## Built-in protection

- **Host names.** The server answers to IP addresses, `localhost` and Tailscale `*.ts.net` names. Any other name gets a 403 unless it is in `ALLOWED_HOSTS`, separated by commas. This stops a hostile web page from reaching the server through your own browser (DNS rebinding).
- **Changes from a browser** must come from the same address, and must be JSON of at most 256 KB. The exception is a firmware upload, which is `application/octet-stream` and may be as large as the 1.9 MB update slot. Add `Content-Type: application/json` to your `curl` commands.
- **Sign-in attempts** share one limit unless a trusted proxy supplies client addresses with `TRUST_PROXY=1`. The limit is 5 free tries, then a wait that doubles from 30 seconds to 15 minutes.
- **Comparisons** of passwords and tokens take constant time.
- **Every answer** has a content security policy with a per-response script nonce in production and inline styles allowed, `X-Frame-Options: DENY` and `nosniff`.

## Reaching it from outside your network

Plain HTTP exposes readings and credentials to anyone able to observe the connection. Over the internet, anyone on the way could read your usage and copy your session or token. In order of preference:

### 1. A private network

[Tailscale](https://tailscale.com/) or WireGuard connects your devices with encryption and opens nothing to the public. Use the server's address on that network. Tailscale addresses and `*.ts.net` names work without any settings.

`tailscale serve` can add HTTPS, which the display's **Stay awake** and browser notifications need. Run this on the server. The address it prints works only on your tailnet:

```bash
tailscale serve --bg http://127.0.0.1:43127
```

### 2. A server with HTTPS

Run it on a rented server behind a reverse proxy such as [Caddy](https://caddyserver.com/), or nginx with certbot.

1. Make sure only the proxy can reach port `43127`. The server listens on all interfaces, so use a firewall. In Docker, change the port line to `127.0.0.1:43127:43127`.
2. Add your domain to `ALLOWED_HOSTS`.
3. Set `TRUST_PROXY=1`, so the sign-in limit sees each visitor's real address.
4. Set `DEVICE_TOKEN`.
5. Check that the proxy sends `X-Forwarded-Proto: https`, so cookies are marked `Secure`. Caddy does this by itself.
6. On the CYD, enter the domain, port `443` and the token, and tick **HTTPS**.

The CYD then encrypts its connection, but does not check that it is talking to your server. To make it check, build the firmware with your proxy's root certificate as `QUOTA_TLS_CA` in `secrets.h`. [How to build it](../firmware/README.md#configure-optional)

### Never

Do not forward the plain HTTP port to the internet. A password without encryption does not survive someone who listens.
