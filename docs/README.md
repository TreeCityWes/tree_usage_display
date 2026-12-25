# Documentation

New here? Start with the [quick start](../README.md#quick-start), then open the Guide in the app at `/guide`.

| Page | What it covers |
| --- | --- |
| [providers.md](providers.md) | Every feed: what it shows, what it needs, published or unofficial |
| [settings.md](settings.md) | Settings, environment variables and data files |
| [phone.md](phone.md) | The phone display, and running the server on an old phone |
| [cyd.md](cyd.md) | The small desk display |
| [drawer-meters-bench.md](drawer-meters-bench.md) | Checking Drawer Meters on a real CYD |
| [overlay.md](overlay.md) | The OBS overlay |
| [alerts.md](alerts.md) | Messages when a limit fills up |
| [reporters.md](reporters.md) | Antigravity on another computer |
| [security.md](security.md) | Passwords, tokens and remote access |
| [backup.md](backup.md) | Saving and restoring settings and data |
| [upgrading.md](upgrading.md) | Installing a new version, and going back |
| [api.md](api.md) | Every HTTP endpoint |
| [troubleshooting.md](troubleshooting.md) | Problems, by what you see |

## Diagrams

| File | Shows |
| --- | --- |
| `system-diagram.svg` / `.png` | The whole setup: provider APIs, the old phone running the server and `/display`, the Wi-Fi router, the CYD, and the one-time setup from a PC. |
| `cyd-wiring.svg` / `.png` | What is wired on the ESP32-2432S029 board and which GPIO the firmware uses for each part. All of it is on the circuit board; nothing needs soldering. |

The SVGs are the source. To redraw the PNGs after editing one, run this from the project folder:

```bash
node -e "for (const n of ['system-diagram','cyd-wiring']) require('sharp')('docs/'+n+'.svg',{density:144}).png().toFile('docs/'+n+'.png')"
```

The GPIO numbers match `firmware/platformio.ini` (display) and `firmware/src/main.cpp` (touch, RGB LED, light sensor, BOOT).
