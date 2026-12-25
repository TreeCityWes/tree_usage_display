# TreeCity.Dev Usage Monitor

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

See how much of your AI plans you have used, in one place: Claude, Codex, Antigravity, Cursor, SuperGrok, Kimi, Z.ai, OpenAI and [others](docs/providers.md). The numbers come from your own accounts. You can watch them on:

| Display | Good for | Set it up |
| --- | --- | --- |
| **Dashboard** (`/`) | Looking closely, with history and advice under Insights | [Quick start](#quick-start) |
| **Phone or tablet** (`/display`) | A spare phone on a stand | [docs/phone.md](docs/phone.md) |
| **CYD**, a small touch screen of about $10 | Seeing your limits without opening anything | [docs/cyd.md](docs/cyd.md) |
| **Stream overlay** (`/overlay/studio`) | OBS streams and recordings | [docs/overlay.md](docs/overlay.md) |

One server collects the readings, and every display asks it for them. You do not need any hardware to start.

![The server on a computer or an old phone, with the providers, the phone display and the CYD around it](docs/system-diagram.png)

## Quick start

**1. Start the server.** With Docker:

```bash
git clone https://github.com/TreeCityWes/tree_usage_display.git
cd tree_usage_display
docker compose up -d
```

Or with a current Node.js 22 release or newer, in the same folder:

```bash
npm install
npm run dev
```

Both listen on port `43127` on all network interfaces. Docker keeps its data in the `monitor-data` volume, Node.js in `data/`.

**Before sharing the server**, set `DEVICE_TOKEN` to protect the display feed and aggregate health. They are open on your network by default. [Access rules](docs/security.md). For unattended collection, set `MONITOR_ORIGIN=http://127.0.0.1:43127` and restart. Use the machine’s numeric LAN address if the service listens only there.

Claude, Codex, SuperGrok and Antigravity are read through programs signed in on the server's own computer. Inside Docker those sign-ins are not visible, so run the server with Node.js if you use them. Feeds that need a key work in both.

**2. Claim it.** Open `http://127.0.0.1:43127`. The first visit asks for a new password and a one-time setup code. The server prints the code when it starts. With Docker, `docker compose logs` shows it.

**3. Connect a plan.** Go to Settings, Feeds. Each feed says what it needs. A first reading takes up to a few minutes. [docs/providers.md](docs/providers.md) lists every provider.

To look around without any account, switch on **demo mode** in Settings, Display. The displays then play a 64-second story with made-up numbers.

**4. Learn to read it.** The **Guide** in the app (`/guide`) has a live example, explains each word and helps when something looks wrong.

**5. Add a display** from the table above, if you like.

## Documentation

- [Providers](docs/providers.md): what each feed shows, what it needs, and which sources are unofficial
- [Settings](docs/settings.md): what you can change, and where your data is kept
- [Phone display](docs/phone.md), and running the server on an old Android phone
- [CYD](docs/cyd.md): the desk display, from buying to updating
- [Stream overlay](docs/overlay.md) for OBS
- [Alerts](docs/alerts.md) to Discord, Slack, ntfy, Google Chat, Telegram or your own webhook
- [Reporters](docs/reporters.md): reading Antigravity on another computer
- [Security and remote access](docs/security.md)
- [Backup and restore](docs/backup.md)
- [Upgrading and rolling back](docs/upgrading.md), and the [changelog](CHANGELOG.md)
- [API reference](docs/api.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Firmware](firmware/README.md): building, flashing, pins and controls

## Good to know

- Many plan limits can only be read through **unofficial** sources, which can change or stop without notice. [Which ones, and what that means](docs/providers.md#unofficial-sources).
- Provider keys stay on the server. No display ever receives them.
- Do not open the server's port to the internet. [Use a private network or HTTPS](docs/security.md#reaching-it-from-outside-your-network).
- This is a hobby project, not a supported product.

## Development

```bash
npm run dev        # development server on port 43127
npm run lint
npm run typecheck  # on a fresh clone, run `npx next typegen` first
npm test
```

`npm run build` and `npm start` run it without the development tools. Conventions for contributors and coding agents are in [AGENTS.md](AGENTS.md).

`npm run smoke` checks a running server with read-only requests. Export `SMOKE_BASE` and, for a protected display, `DEVICE_TOKEN` in the shell. After `npm run build`, use `npm run smoke:integration` to exercise writes, unattended collection and repeatability on an isolated temporary server.

## License

[MIT](LICENSE) © 2026 TreeCity ([treecity.dev](https://treecity.dev))

Third-party libraries keep their own licences. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
