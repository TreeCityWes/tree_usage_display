# Settings and data

Open Settings at `/config`. Each section has its own address, so you can link to it.

| Section | What is there |
| --- | --- |
| `/config#appearance` | The palette and the face the displays use |
| `/config#feeds` | Your feeds: their order, names, colours, budgets, marks and keys. Adding a provider or a feed of your own, and where Antigravity is read |
| `/config#alerts` | Where alerts go and which ones are sent. See [alerts.md](alerts.md) |
| `/config#display` | Title, orientation, quiet hours, demo mode, and whether API feeds appear on the screens |
| `/config#device` | Firmware updates for the CYD. See [cyd.md](cyd.md#updating-the-firmware) |
| `/config#backup` | Saving and restoring settings. See [backup.md](backup.md) |

Some things worth knowing:

- **Warning and critical marks** are 70% and 90% for each feed until you change them. `ALERT n` on a display counts the feeds that are over a mark right now. It is not a list of unread messages.
- **Orientation** is portrait (240×320) or landscape (320×240). The CYD turns at its next reading, with no new firmware.
- **Quiet hours** follow the server's clock. If the end is earlier than the start, they run past midnight.
- **Show it dimmed** in a feed's settings (`ghost` in the API) keeps a feed in view, dim and last, without counting it. To hide it, switch it off.
- **Order**: drag a feed by its handle, or focus the handle and press the up and down arrow keys. Until you do, the server sorts them. "Use the automatic order" goes back to that.
- **Demo mode** shows made-up numbers on every display. Collecting and alerts pause until you switch it off. The showreel runs four dollar feeds for 64 seconds and repeats. Drawer Meters adds a fifth that stays at 50%, and shows its Runway gauge. "Full roster" shows your own feeds with made-up values, to check a layout.
- The feed list is saved as a whole. If you edit it in two browser tabs at once, the last save wins.

## Faces, palettes and programmes

A **face** is the way a display draws your feeds. A **palette** is the nine colours it uses. The phone draws every face. The CYD draws Classic, Signal Plan, Drawer Meters, Filament Bay, Flood, Numerals, Canopy and Departures, and shows Classic for the others. A CYD with firmware from before Numerals, Canopy and Departures shows Classic for those three until you update it.

The server can also change the look by the clock: at set times, or by taking turns. It can keep up to 24 palettes of your own. The [API](api.md#settings) describes both, as `programme` and `savedThemes`.

## Environment variables

Settings in the browser are enough for most people. For a server run as a service, copy `.env.example` to `.env`. It lists every provider key. These can only be set there:

| Variable | What it does |
| --- | --- |
| `QUOTA_TOKEN` | Lets scripts change things through the API. See [security.md](security.md#tokens-for-programs) |
| `DEVICE_TOKEN` | Makes displays send a token to read the numbers |
| `TZ` | Time zone for the clock, quiet hours and times like `OUT ~TUE 5PM`, such as `America/New_York`. Docker uses UTC unless you set it |
| `ALLOWED_HOSTS` | Extra host names the server answers to, separated by commas |
| `TRUST_PROXY` | Set to `1` only behind a reverse proxy |
| `STORE_DIR` | Where data is kept, instead of `data/` |
| `OPENAI_ORG_ID` | The OpenAI organization, if the key needs it |
| `ALLOWED_DEV_ORIGINS` | Other computers that may open the development server |

Restart the server after changing them.

## Data files

Everything is kept in `data/`, in the `/data` volume with Docker, or in the folder named by `STORE_DIR`.

| File | Contents |
| --- | --- |
| `store.json` | Settings and the latest readings |
| `secrets.json` | Provider keys and alert addresses. **Private** |
| `auth.json` | The password, stored as a salted hash. **Private** |
| `reporters.json` | Other computers that report, with hashes of their tokens |
| `history.jsonl` | Past readings: up to 90 days, thinned to one an hour after 7 days |
| `alerts.json` | The last 50 alerts |
| `firmware/` | A firmware image waiting for a CYD |

If `store.json` is damaged, the server renames it to `store.json.corrupt-<time>` and starts with fresh settings.

## Today’s budget

In Insights or a dashboard feed’s details, a daily budget estimates how much more you can use by local midnight. The monitor divides the percentage points remaining by the time to reset and allocates the share for the rest of today. For example, at 10 AM with 60 points left and five full days until reset, the next 14 hours get 7 points. Starting from 40% used, aim for 47% by midnight.

This target updates with each reading. If the limit resets before midnight, the budget shows everything remaining until that reset. Each meter stands alone. A five-hour limit can interrupt usage even with room in the weekly budget. Budgets need a fresh percentage reading with a known future reset and a window of at least one day. They disappear during demo mode or a connection error. They never enforce limits or change alert thresholds.

## Subscription review

In **Insights → Subscription review**, enter the monthly USD equivalent of each active subscription. For annual billing, divide the amount by 12. Use zero for a free plan and clear the field for an unknown price. The total counts priced plans only. Prices come from you and are saved on the server. Claude Fable shares Claude’s price. Antigravity’s two feeds share a price too. Disabled, dimmed and unconfigured feeds and API spend are excluded.

The seven-day peak uses available readings. An empty cell means no usable history. Each meter has its own average share left at reset over the last 90 days. Only cycles bounded by two recorded resets with a reading near the end and no gaps longer than three hours count. A rolling meter without observed resets may never qualify.

A lower-tier review requires at least two complete cycles per meter, coverage over the last seven days with no gaps longer than three hours, fresh readings and all observed peaks below 50%. A single busy limit can matter even when the others barely move. Review prices are current charges for the flagged plans. Actual savings depend on alternative tiers and which features you need. No billing changes are made.

The report is available to administrators. Prices appear in settings backups and in [weekly Telegram reports](alerts.md#weekly-subscription-report) if enabled.
