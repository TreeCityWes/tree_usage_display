# Alerts

The server can send a message when a limit fills up. Set it up in Settings, Alerts.

## Where alerts go

You can use up to three addresses, and Telegram as well.

| Service | What to enter |
| --- | --- |
| Discord | A channel's webhook address |
| Slack | An incoming webhook address |
| ntfy | The topic's address. For your own ntfy server, write `ntfy://host:port/topic`, or `ntfys://` for HTTPS |
| Google Chat | A space's webhook address |
| Telegram | A bot token from `@BotFather`, and the chat it should write to |
| Anything else | An address that accepts a JSON POST. The message is in its `text` field |

**Send test** shows what the service really answered. You can also set the addresses as `WEBHOOK_URL`, `WEBHOOK_URL_2`, `WEBHOOK_URL_3`, and `TELEGRAM_BOT_TOKEN` with `TELEGRAM_CHAT_ID`.

The server only sends to these addresses. It does not follow redirects, and it refuses link-local and cloud metadata addresses. Addresses on your own network are fine. A failed message is tried again a few times, with growing pauses.

## What is sent

| Event | At first |
| --- | --- |
| A feed turns critical (90% unless you changed it) | On, at most once an hour for each feed. One held back by that is sent when the hour is over, if the feed is still critical |
| A feed that was critical is back to normal, below its warning mark | On |
| A feed turns high (70% unless you changed it) | Off |
| A limit resets, if at least half of it was used | Off |
| A feed gives no reading for 10 minutes | Off |
| Reminders while a feed stays critical, every 5 minutes to 24 hours | Off |

Alerts can also wait for quiet hours to end. You then get one summary.

## When nothing arrives

- **For unattended alerts**, set `MONITOR_ORIGIN=http://127.0.0.1:43127` to the server’s numeric local HTTP listener and restart. A minute timer requests health and the normal collector schedule still applies. Without it, keep a display, dashboard or health monitor polling.
- **Dimmed feeds and stale readings** never cause a usage alert.
- **Demo mode** pauses all alerts.
- **Recent alerts** in Settings lists the last 50, with the answer for each.

## In the browser

**Notifications in this browser** need HTTPS or `localhost`, and a tab that stays open.

## Independent local health checks

The optional Linux watcher runs outside the web server. Schedule `node scripts/health-watch.mjs` once per minute as a systemd user service with `StateDirectory=usage-monitor-watch` and `StateDirectoryMode=0700`. Set `MONITOR_ORIGIN` to the same local HTTP listener as the application. Set `DESKTOP_ALERTS=1` to use the local desktop’s `notify-send` in addition to the journal. The watcher needs no provider keys or admin token.

It requests only aggregate health with `?passive=1`. Two consecutive matching samples trigger a notice for a change, including recovery, an increased problem count, a server outage or six minutes without collection. A paused demo is silent. Provider names, readings and account details stay off the desktop. If device authentication is enabled, this anonymous probe reports access denied. Arrange an authenticated replacement before switching access policies.

These notices cover service health. Quota thresholds and recovery messages still use the destinations in Settings → Alerts.

### Telegram for reliability notices

With the Linux user timer already active, open a chat with your Telegram bot and send it `/start`. Run `bash scripts/setup-telegram-watch.sh` from the project folder. Enter the bot token and destination chat ID at the hidden prompts. The command sends one test message. It switches the watcher from desktop to Telegram only after Telegram confirms the send. A failed test leaves the previous destination in place.

The watcher loads credentials from private files under `~/.config/usage-monitor-watch/` via systemd. It keeps separate notification state for Telegram and retries unsuccessful sends on the next check while the condition persists. The watcher can report a stopped web service as long as the host and its internet connection are working. It cannot report a powered-off host. This setup leaves quota alerts unchanged.

For an existing bot with a forum topic, run `bash scripts/setup-telegram-watch.sh --with-topic` and supply the topic ID at the third hidden prompt. Use 1 for General. Messages start with **📊 Usage Monitor**. Setup saves a separate private copy of the selected credentials. Repeat setup if the bot token, chat or topic changes. The watcher only sends messages and leaves incoming bot updates alone.

## Telegram quota notifications

Quota alerts use the warning, critical and recovery preferences in Settings → Alerts. Enable warning notifications for an earlier heads-up. The daily budget is guidance and does not trigger notifications. A Telegram destination receives the feed label, usage and relevant reset information. Choose a private chat or trusted topic.

For a forum topic set `TELEGRAM_THREAD_ID` in the server environment. Empty or 1 sends to General. To reuse the independent watcher’s destination on Linux, configure the web service with `MONITOR_TELEGRAM_CREDENTIALS=1` and three systemd LoadCredential entries named `telegram-token`, `telegram-chat` and `telegram-topic` pointing at the matching watcher files. These take precedence over saved Telegram settings. Restart the web service after credential rotation and verify with Send test.
