# Third-party notices

This project's own code is MIT licensed (see [LICENSE](LICENSE)). It builds on the open-source work below. Each project keeps its own licence. The full licence texts ship with each package: in `node_modules/<name>/` for the web app, and in `firmware/.pio/libdeps/cyd/<name>/` after a firmware build.

## Firmware (compiled into the CYD image)

The factory image from `npm run firmware:bundle`, `npm run flash` and the browser flasher contains these libraries.

| Library | Version | Licence | Copyright |
| --- | --- | --- | --- |
| [TFT_eSPI](https://github.com/Bodmer/TFT_eSPI) | 2.5.43 (pinned exactly in `firmware/platformio.ini`) | FreeBSD (Bodmer's code). It also contains MIT code from Adafruit_ILI9341 and BSD code from Adafruit_GFX; see its `license.txt`. | Bodmer; Adafruit Industries |
| [ArduinoJson](https://github.com/bblanchon/ArduinoJson) | ^7.3.0 | MIT | Benoît Blanchon |
| [XPT2046_Touchscreen](https://github.com/PaulStoffregen/XPT2046_Touchscreen) | commit d57f64c (v1.4) | MIT | Paul Stoffregen |
| [Arduino core for the ESP32](https://github.com/espressif/arduino-esp32) | from PlatformIO `espressif32` | LGPL-2.1. Its ESP-IDF base is Apache-2.0. | Espressif Systems and contributors |

**Code ported from TFT_eSPI.** `firmware/include/cyd_raster.h` is this project's own file, but it contains code copied and adapted from TFT_eSPI 2.5.43 (`TFT_eSPI.cpp` and `TFT_eSPI.h`): the dial's raster routines `drawSmoothArc`, `drawArc`, `drawWedgeLine` and `drawWideLine`, with their helpers `alphaBlend` / `fastBlend`, `sqrt_fraction` and `wedgeLineDistance`. They were moved to panel coordinates so that a strip render and a full render give the same pixels. That code stays under Bodmer's FreeBSD licence (Copyright (c) 2023 Bodmer). The file carries the copyright notice, the two conditions and the disclaimer in full, so they travel with the source; this section is the notice for binary images. The port is checked against the exact 2.5.43 pin, so the pin and the port must change together.

**Glyphs from Archivo.** `firmware/include/cyd_glyphs.h` and `src/lib/cyd-faces/glyphs.ts` hold letters and figures rasterised from the [Archivo](https://github.com/Omnibus-Type/Archivo) typeface by `firmware/tools/make_cyd_glyphs.py`. The Canopy, Departures and Numerals faces draw with them on the CYD and in its preview. Copyright 2020 The Archivo Project Authors. That data is under the [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/), not the MIT licence.

The Arduino core is LGPL-2.1. Because this project's full source and build setup are public, you can rebuild the image with a changed core: run `npm run firmware:bundle` after editing it.

## Web app (server, dashboard, phone display)

| Package | Licence |
| --- | --- |
| [Next.js](https://github.com/vercel/next.js) | MIT |
| [React and React DOM](https://github.com/facebook/react) | MIT |
| [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | MIT |
| [clsx](https://github.com/lukeed/clsx) | MIT |
| [tailwind-merge](https://github.com/dcastil/tailwind-merge) | MIT |

Build and test tools (ESLint, TypeScript, Vitest, sharp and their dependencies) only run on the developer's machine. They are not part of the phone bundle's runtime code.

## Browser flasher page

[ESP Web Tools](https://github.com/esphome/esp-web-tools) 10.4.0 (Apache-2.0, by the ESPHome project) does the flashing. The page loads it from unpkg.com; it is not copied into this repo.

## Not included

- **Provider names** appear only as plain text, to label which account a meter belongs to. This project is not affiliated with or endorsed by any provider. No logos are used.
- **3D-printed case.** Case models are separate works by their designers, under their own licences. The [README](README.md) links to them; they are not redistributed here.
