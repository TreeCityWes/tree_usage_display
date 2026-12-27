# API reference

Everything the displays and the website use is plain HTTP with JSON. In the examples, set `SERVER` to your server's address, such as `http://192.168.1.80:43127`.

- **Reading** the compact display and aggregate health is open unless `DEVICE_TOKEN` is set. Snapshots, history and detailed provider status always require a session or a device or admin token in `X-Quota-Token`.
- **Changing** needs `QUOTA_TOKEN` as `X-Quota-Token`, or a signed-in browser.
- Changes are sent as JSON with `Content-Type: application/json`, at most 256 KB. Send a body even when none is needed (`-d '{}'`): a change without a length is refused.
- Errors answer with a fitting status and `{"error": "what is wrong"}`.

[Who may use which address](security.md#what-each-address-requires)

## Reading the numbers

### `GET /api/device`

What the CYD, the phone and the overlay draw. Its keys are short to keep it small, and shipped firmware relies on them: new ones are only ever added.

| Key | Meaning |
| --- | --- |
| `t`, `hdr`, `i` | Server time, title, and milliseconds until the next request |
| `a` | Feeds over a mark right now, or on course to run out before they reset |
| `f` | The feeds, in display order |
| `f[].n`, `p`, `lv` | Short name, highest percent used, and level: `ok`, `warn` or `crit` |
| `f[].wa`, `ca` | Warning and critical marks |
| `f[].st` | `1` when stale |
| `f[].g` | `1` when ghosted |
| `f[].login` | `1` when the program behind the feed has to be signed in again on the server. `st` is then `1` too |
| `f[].eta` | `OUT ~3:40PM`, `OUT ~TUE 5PM` or `OUT ~JAN 12`: when a limit runs out at the present pace. A leading window code, as in `M OUT ~THU 12AM`, names the limit when it is not the fullest one. At most 17 characters |
| `f[].em` | Minutes until that run-out. Only together with `eta` |
| `f[].ol` | How the forecast looks: `warn` when a limit runs out early or only just lasts, `crit` when it runs out soon. Left out when all is well |
| `f[].rw` | Drawer Meters only, on the feed that hits a limit first: the limit `k` and the minutes left `m`, `0` when it is full |
| `f[].w[]` | Its limits: code `k` (`5H`, `W`, `M`, `BAL`), used `u`, limit `l`, percent `p`, level `lv` (the worse of its marks and its forecast, so a window can be `crit` at 60%), and minutes to the reset `r` when known and active. `o` (`OUT ~SUN 2AM`) is there when this limit runs out too, after the one in the feed's `eta` |
| `dim`, `demo`, `o`, `th`, `fc` | Quiet hours, demo mode, landscape, palette and face. Left out when they are at their defaults |

### `GET /api/snapshot`

The dashboard receives full readings. Ignore `resetAt` when `noReset` or `idle` is true. Otherwise the reset is milliseconds since 1970. Each feed includes `spark` (the last 24 hours, one value for each half hour), and `checkedAt`, the last good reading. `device` holds the payload above.

### `GET /api/history`

| Parameter | Meaning |
| --- | --- |
| `days` | How far back, `1` to `90`. Default `7` |
| `feed` | One feed's id. An unknown one answers 404 |
| `detail=full` | Every stored point. Otherwise at most 500 for each limit, with the peaks kept |

```bash
curl -H "X-Quota-Token: $QUOTA_TOKEN" "$SERVER/api/history?feed=claude&days=30"
```

```json
{
  "from": 1795575288000,
  "to": 1798167288000,
  "feeds": [
    {
      "id": "claude", "label": "Claude", "short": "CLAUDE", "color": "#36ff9a", "unit": "%", "group": "sub",
      "windows": [{ "key": "hour", "code": "5H", "points": [[1798080959480, 42.6]], "resets": [1798084559480] }]
    }
  ]
}
```

A point is a time and a percent. Points are at least 10 minutes apart, unless a level changes or a limit resets. After 7 days only the peak of each hour is kept, and after 90 days nothing. Demo numbers are never stored.

### `GET /api/health`

Says whether every provider is being read. Good for an uptime monitor.

```bash
curl "$SERVER/api/health"
```

| Key | Meaning |
| --- | --- |
| `state` | `ok`, `degraded` (some fail), `down` (all fail), `paused` (demo mode), `starting` or `not-configured` |
| `ok` | `true` or `false` |
| `problems` | How many providers need attention |
| `providers[]` | For each: `code`, `title`, `fix` (steps in plain words), `since`, `lastOkAt`, `nextTryAt` |

The codes are `ok`, `off`, `not-configured`, `login-expired`, `key-rejected`, `no-permission`, `rate-limited`, `provider-down`, `network`, `format-changed`, `no-plan`, `paused` and `unknown`.

With `?strict=1` it answers status 503 while the state is `degraded` or `down`. Use that if your monitor only looks at the status.

Use `?passive=1` on health, device or snapshot for a probe without triggering collection. Health with `?ready=1` returns 503 unless the state is healthy, the last collection is less than two stale intervals old and the last store write has not failed. Anonymous health responses omit provider details.

By default, asking also starts a collection when one is due. A monitor therefore keeps readings and [alerts](alerts.md) going when no display is on.

### `GET /api/collect`

The last result for each provider. Requires a session or a device or admin token.

## Sending numbers

### `POST /api/ingest`

Adds usage to a **manual** feed. Other feeds are refused.

```bash
curl -X POST "$SERVER/api/ingest" -H "X-Quota-Token: $QUOTA_TOKEN" \
  -H "Content-Type: application/json" -d '{"feedId": "build-minutes", "amount": 12}'
```

### `POST /api/collect`

Collects now. `?source=codex` collects one provider only.

```bash
curl -X POST "$SERVER/api/collect?source=codex" -H "X-Quota-Token: $QUOTA_TOKEN" \
  -H "Content-Type: application/json" -d '{}'
```

### `POST /api/readings`

Used by [reporters](reporters.md), with their own token in `X-Reporter-Token`. It answers `{ok, serverTime, ignored}`, where `ignored` lists feeds that were off or already had a newer reading.

| Status | Meaning |
| --- | --- |
| 401 | Unknown or revoked token |
| 413 | More than 8 KB |
| 429 | More than 12 reports in a minute |

The reporter's clock may be off by up to 5 minutes, and a reading may be at most 10 minutes old.

### `/api/reporters`

`GET` lists them. `POST {"name": "Office PC"}` adds one and answers with its token, once. `DELETE ?id=…` revokes one. There can be 16. `POST /api/reporters/retry` lifts the pause of the server's own `agy`.

## Settings

### `/api/config`

`GET` answers with all settings and which keys are saved, never the keys themselves. `PATCH` changes only what you send:

```bash
curl -X PATCH "$SERVER/api/config" -H "X-Quota-Token: $QUOTA_TOKEN" \
  -H "Content-Type: application/json" -d '{"quiet": {"start": "23:00", "end": "07:00"}}'
```

| Key | Value |
| --- | --- |
| `title` | Up to 14 characters |
| `feeds`, `order` | Changes to feeds, and their order. At most 32 feeds |
| `orientation` | `portrait` or `landscape` |
| `quiet` | `{"start": "HH:MM", "end": "HH:MM"}`, or `null` |
| `apiOnScreens` | Whether API feeds appear on the screens |
| `demo`, `demoMode` | Demo mode on or off, and `showreel` or `full` |
| `pollIntervalMs` | How often displays ask, `5000` to `10000` |
| `theme`, `customBg`, `customGlow` | A palette key, `custom` with two `#rrggbb` colours, or `saved:<id>` |
| `face` | One of the 18 faces. `GET` lists them |
| `savedThemes` | Up to 24 of your own palettes: `id`, `name` and nine `#rrggbb` `roles` |
| `programme` | A look that changes by the clock. See below |
| `clock` | `{"h12": true, "hideSeconds": true}` |
| `alertPrefs` | Which [alerts](alerts.md#what-is-sent) are sent |

`programme` is one of these, with at most 8 entries. It uses the server's clock.

```json
{ "mode": "off" }
```

```json
{ "mode": "schedule", "slots": [{ "start": "07:00", "face": "classic", "theme": "arctic" }, { "start": "20:00", "face": "halo", "theme": "halo-dusk" }] }
```

```json
{ "mode": "rotate", "everyMin": 30, "items": [{ "face": "transit", "theme": "phosphor" }, { "face": "almanac", "theme": "amber" }] }
```

`POST` adds a manual feed, or brings back a provider's feed with `source`. `DELETE ?id=…` removes a manual feed. A provider's feed can only be switched off.

### `PUT /api/config/secrets`

Saves keys by name, such as `{"OPENROUTER_API_KEY": "…"}`. An empty value deletes one. The answer never contains a key.

### `/api/config/backup`

`GET` downloads the settings and `POST` restores them. `?dryRun=1` only lists what would change. See [backup.md](backup.md).

## Alerts

`GET /api/alerts` lists the last 50 and the places they go. `POST /api/alerts/test` sends a test to all of them, or to one with `{"destination": "WEBHOOK_URL"}`. The names are `WEBHOOK_URL`, `WEBHOOK_URL_2`, `WEBHOOK_URL_3` and `TELEGRAM`. It allows 5 tests a minute, and answers 409 when there is nowhere to send to.

## Firmware

For the CYD's updates over Wi-Fi: `POST /api/firmware` uploads an app image as `application/octet-stream`. `POST /api/firmware/arm` with `{"otaPassword": "…", "sha256": "…"}` offers the reviewed file to the boards. Use the SHA-256 shown by the upload response. A different or missing digest returns 409. `GET /api/firmware` shows its state and the boards seen, and `DELETE` withdraws it. Boards download it from `/api/firmware/image`. See [the firmware guide](../firmware/README.md#web-firmware-updates-from-config).

## Signing in

The website uses `/api/auth/status`, `setup`, `login`, `logout`, `logout-all` and `password`. Programs do not need them: use `QUOTA_TOKEN`.

The optional `alertPrefs` booleans `telegramMorning`, `telegramEvening` and `telegramForecast` each default to false. See [Telegram guidance](alerts.md#telegram-guidance) for times and delivery rules.

### Subscription review

`GET /api/subscriptions` requires an admin session or admin token. It returns active plans, meter statistics, the number of priced plans, monthly total and cost of plans marked for review (integer USD cents). A device token cannot read the report.

Use `PATCH /api/config` with `{"feeds":[{"id":"claude","monthlyCents":1999}]}` to set a subscription price. Use the parent feed for a shared plan. Send zero for free or null to clear. The optional `alertPrefs.telegramWeekly` boolean enables [weekly reports](alerts.md#weekly-subscription-report).
