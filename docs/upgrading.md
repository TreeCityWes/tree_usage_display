# Upgrading and rolling back

This page upgrades a server that runs `npm start` from a git checkout as a systemd user service, and explains the way back. [Docker and phones](#docker-and-phones) are at the end. [CHANGELOG.md](../CHANGELOG.md) lists what is new.

## What changes by itself

Without touching a setting, the displays show what they showed before: the same feeds in the same order, the same face, palette, orientation and marks. A CYD with firmware 0.6.0 or 0.7.0 keeps working, and gets the same data as before.

These things do change:

- **You have to sign in again**, as after every restart. Reload any page that was open, including `/display` on phones and the browser source in OBS.
- **The dashboard, settings and sign-in are redrawn**, and take on the palette of your displays.
- **Alerts are worded differently.** Changes noticed at the same time arrive as one message. A generic webhook still gets `text`, plus new fields. A feed that eases down from critical through its warning band now also says it is back to normal. The upgrade itself sends nothing.
- **A provider that keeps failing is asked less often**, up to every 30 minutes. A new key or sign-in is noticed at once.
- **The data folder gets new files**: `history.jsonl` (up to 90 days of readings, usually below 10 MB and never above about 17 MB), `alerts.json`, and `reporters.json` once you add one.

The new providers stay hidden until they have a key. Look in your `.env` for keys you put there for something else, because the server now uses them. This prints names only:

```bash
grep -oE '^(OLLAMA_API_KEY|ELEVENLABS_API_KEY|COPILOT_USAGE_TOKEN|OPENROUTER_API_KEY|DEEPSEEK_API_KEY|TELEGRAM_[A-Z_]+|WEBHOOK_URL_[23])=' .env
```

## Before you start

- The build needs internet access, for the packages and for the fonts it packs into the app. The finished server serves the fonts itself.
- `git status` must show no changed files. Commit or undo yours first.
- Expect the server to be off for about a minute. The CYD says `LINK DOWN` or `LINK LOST` meanwhile and recovers by itself.

The commands use a service called `usage-monitor`. Run each block in the same terminal, from the project folder.

## Upgrade

Fetch the new version first. Nothing changes yet:

```bash
git fetch
git tag -f before-upgrade
```

Stop the server and set the old version aside, with a copy of the data. The copy holds your keys, so only you can open it:

```bash
BACKUP=~/usage-monitor-before-upgrade
mkdir -m 700 "$BACKUP"
systemctl --user stop usage-monitor
cp -a data "$BACKUP/data"
mv .next node_modules "$BACKUP/"
```

If `mkdir` says the folder exists, an older copy is there. Choose another name.

If `.env` sets `STORE_DIR`, copy that folder instead of `data`.

Get the new version, build it and start it:

```bash
git merge --ff-only
npm ci
npm run build
systemctl --user start usage-monitor
```

`git merge --ff-only` takes the branch yours follows. To take another one, name it: `git merge --ff-only modernize`.

If one of these fails, do not start the server. [Roll back](#roll-back) and look at the message in peace.

Check it, with the address the server listens on. Without a `QUOTA_TOKEN` this only reads:

```bash
SMOKE_BASE=http://127.0.0.1:43127 npm run smoke
```

## The first five minutes

1. **Sign in** and look at the dashboard. If a provider does not answer, a notice says which one, why, and what to do.
2. **SuperGrok says it is not signed in**: on the server, as the user the service runs as, run `grok login`. The feed comes back within a few seconds, without a restart.
3. **OpenCode Go did not accept the key**: create a new `oc_sk_…` key at `opencode.ai/auth`. If the old one is in `.env`, replace it there and run `systemctl --user restart usage-monitor`, because `.env` wins over Settings. Otherwise paste it in Settings, Feeds.
4. **Alerts**: in Settings, Alerts, choose **Send test**. It shows what the service really answered.
5. **Displays**: reload `/display` on each phone. The CYD needs nothing.

### Antigravity on a Windows PC

If `agy` is signed in on a PC and not on the server, that PC can send the readings. It needs Node.js 20 or newer.

1. In Settings, Feeds, under **Where Antigravity is read**, choose **Add a computer**, give it a name and choose Windows.
2. Check the server's address. It must open in a browser on the PC. `localhost` does not work.
3. Copy the first block into PowerShell on the PC. Not into Git Bash, which changes `/usage` into a file path. It sends the first report, and Settings says when it has arrived.
4. Run the second command there. It prints a Task Scheduler command. Run that one too, and the PC reports every five minutes.

More in [reporters.md](reporters.md).

### Firmware 0.8.0 on the CYD

This is optional and can wait. It adds the faces Numerals, Canopy and Departures, taps on the top and bottom of a page, a 12-hour clock, and an explanation when the connection is lost. If the board still has 0.6.0, it also gets Runway on Drawer Meters and the right colours: 0.6.0 paints every palette sent by the server slightly wrong. Until then a CYD shows those three faces as Classic, in their palette.

1. On a computer with PlatformIO, run `npm run firmware:bundle`. It writes `public/firmware/usage-monitor-app.bin`.
2. In Settings, Device, choose that file, and enter the OTA password you gave the board when you set it up.
3. The board installs it after its next request. If the new version cannot reach the server within 10 minutes, the board returns to the old one.

## Roll back

The old version starts at once, because it was only set aside:

```bash
BACKUP=~/usage-monitor-before-upgrade
systemctl --user stop usage-monitor
rm -rf .next node_modules
cp -a "$BACKUP/.next" "$BACKUP/node_modules" .
git switch --detach before-upgrade
cp data/store.json "$BACKUP/store-from-new-version.json"
cp "$BACKUP/data/store.json" data/store.json
systemctl --user start usage-monitor
```

This puts your old settings and look back. Settings you changed since the upgrade are gone, and the readings are replaced within minutes. Your keys, your password and the history stay.

To go forward again, run `git switch -`. Then follow the upgrade from `BACKUP=` on, with another folder name.

### What the old version does with new settings

You can leave out the two `cp` lines for `store.json`. The old version starts and reads the new file, with these effects:

| You had chosen | The old version shows |
| --- | --- |
| Nothing new | Everything as before |
| A face it does not have | Classic. **The choice is lost**, also for a later upgrade |
| One of your saved palettes, or a palette of a new face | Phosphor. **The choice is lost**, but the saved palettes stay in the file |
| A programme that changes the look by the clock | The face and palette chosen in Appearance, without changing them. The programme continues after a new upgrade |
| Your own order of feeds | Its automatic order. Yours comes back after a new upgrade |
| A 12-hour clock, alert choices, new alert destinations | It ignores them. Critical and recovery alerts go to the first webhook |
| A provider it does not know | Nothing for it. If you save any key in the old Settings, it removes the keys it does not know |

A CYD that already has firmware 0.8.0 works with the old server.

## Docker and phones

**Docker.** The volume is kept. Make [a copy of it](backup.md#everything) first, then:

```bash
docker tag treecity-usage-monitor treecity-usage-monitor:before-upgrade
git pull --ff-only
docker compose up -d --build
```

To go back: `docker compose down`, `docker tag treecity-usage-monitor:before-upgrade treecity-usage-monitor`, `docker compose up -d --no-build`.

**A server on a phone.** Build a new bundle and unpack it over the old one, as in [phone.md](phone.md#run-the-server-on-an-old-android-phone). The data is outside that folder and stays.
