# Diagrams

| File | Shows |
| --- | --- |
| `system-diagram.svg` / `.png` | The whole setup: provider APIs, the old phone running the server and `/display`, the Wi-Fi router, the CYD, and the one-time setup from a PC. |
| `cyd-wiring.svg` / `.png` | What is wired on the ESP32-2432S029 board and which GPIO the firmware uses for each part. All of it is on the circuit board; nothing needs soldering. |

The SVGs are the source. To redraw the PNGs after editing one:

```bash
node -e "for (const n of ['system-diagram','cyd-wiring']) require('sharp')('docs/'+n+'.svg',{density:144}).png().toFile('docs/'+n+'.png')"
```

The GPIO numbers match `firmware/platformio.ini` (display) and `firmware/src/main.cpp` (touch, RGB LED, light sensor, BOOT).
