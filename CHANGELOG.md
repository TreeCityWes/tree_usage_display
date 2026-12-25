# Changelog

Newest first. [docs/upgrading.md](docs/upgrading.md) explains how to upgrade, and how to go back.

## Unreleased · server 0.2.0 and firmware 0.8.1

- Failed writes leave the previous settings active. Restore preserves provider identity and prepaid dollars. Unknown reset times no longer create countdowns.
- Detailed readings require authentication. Compact device reads retain the existing default. OBS clears rejected readings and phone paging survives frequent refreshes.
- Stale readings no longer create fresh usage events. Retries stay bound to their original destination. Optional `MONITOR_ORIGIN` enables unattended collection.
- The web updater accepts portal-only builds and binds approval to the reviewed file. New firmware confirms boot after rendering a valid response.
- Added passive and readiness checks, isolated smoke tests and a staged systemd upgrade with recovery. Review [access](docs/security.md) and [upgrade instructions](docs/upgrading.md) before switching.

## 2026-12-24: a new interface, and firmware 0.8.0

A store from before this version shows the same feeds, order, face and palette on every display. Everything new is off or hidden until you choose it.

### Added

- **Seven faces**: Orrery, Transit, Almanac, Arcade, Numerals, Canopy and Departures, each with its own palettes. That makes 18 on the phone. The CYD draws eight of them: the last three are new there.
- **Your own look**: a palette editor that checks contrast, up to 24 saved palettes, a preview before you apply, and a programme that changes the look at set times or in turns.
- **Insights** (`/insights`): what to use next, what runs out first, how fast you are going, when limits reset, your week, and the history as CSV. Readings are now kept for 90 days.
- **Antigravity from another computer**: a small script reports from the PC where `agy` is signed in. A paused reading says why, and can be started again.
- **Providers**: Ollama Cloud, ElevenLabs, GitHub Copilot, OpenRouter and DeepSeek. They are built from the providers' documentation and not yet checked with real accounts.
- **Provider health**: when a provider stops answering, the dashboard says why, since when, and how to fix it. `/api/health` does the same for uptime monitors.
- **Alerts** to Telegram, Google Chat and up to three webhooks. Optional: warnings, resets, silent feeds, reminders and quiet hours. There is a real test, a log, and notifications in the browser.
- **A phone's own look**: each phone can choose its face, palette, plans and rotation, on the phone or in its address.
- **Stream overlays** for OBS, with a studio to build them. The older overlay file still works.
- **A guide** (`/guide`) that explains every number, and a page of documentation for each subject.
- **Settings**: search, dragging feeds into order, feed colours, a 12-hour clock, and backup and restore without keys.
- **Account**: change the password, sign out everywhere, and choose whether to stay signed in.
- **Runway** on Drawer Meters: with three, five or seven feeds, the spare gauge on the CYD names the limit that fills first. `SIGN IN` says when a program on the server must be signed in again.

### Changed

- Sign-in, dashboard and settings are redrawn, follow the palette of the displays, and work with a keyboard and on a phone.
- **One forecast everywhere**: the displays, the overlays and the dashboard name the same limit and the same time. The forecast now also uses the pace since the limit last reset, so `OUT ~THU` can appear where a screen used to be silent, and it counts as an alert there. When the time belongs to another limit than the large number's, it says which: `M OUT ~THU 12AM`. The run-out stands where the reset would be. A second limit that runs out has its own time on Classic, Drawer Meters, Quota Tape, Signal Plan, Halo, Flood, Meridian, Tessera and Filament Bay. Red means soon, amber means later, and `1 TIGHT` at the foot of a screen counts feeds that will only just last.
- **One colour for one verdict**: a number and its bar turn amber or red past their marks, and sooner when the forecast says the limit runs out or only just lasts. The stream overlay, the stripes and the lamps follow the same rule, and lamps no longer blink. The marks under a bar still show the thresholds. In the API this is `f[].w[].lv`; `f[].lv` still follows the marks alone.
- **The dashboard names the tightest limit** when nothing is set to run out, with the level it reaches by its reset. "What to use next" shows the figure it ranks by. On the dashboard it reads as advice: `room for 1.3×` or `slow to 0.8×`.
- **Five palettes** whose "all is well" looked like a warning have a calmer colour for it: Night Flight, Ivory Card, Dusk, Heat and After Hours.
- The CYD counts in days from two days on (`3D`, not `74H`), and names the limit when a run-out is not the large number's.
- Flood on the CYD is redrawn: the name stands above the tank, and the number in front of the level.
- Alerts found at the same time are sent as one message, in new words. Generic webhooks still get `text`.
- A failing provider is asked less and less often, up to every 30 minutes, and at once after a new key or sign-in.
- **Firmware 0.8.0**: taps to open a feed and go back, the reason when the connection is lost, a 12-hour clock, limits on slow requests, and a watchdog. Firmware 0.6.0 and 0.7.0 keep working with this server.

### Fixed

- `npm test` could write a test's store into this checkout's `data/`. Tests now use a temporary folder.
- The CYD painted every palette sent by the server in slightly wrong colours. This needs the new firmware.
- A critical alert held back by the hourly limit was lost. It is now sent when the hour is over, if the feed is still critical.
- `OUT ~5:00PM` could mean another day. A later day is now named, as in `OUT ~TUE 5PM`.
- The Docker image answered every API request with an error, because one of Next.js's files was missing from it.
- Built firmware in `public/firmware/` could be downloaded by anyone on the network. It can contain a Wi-Fi password.
