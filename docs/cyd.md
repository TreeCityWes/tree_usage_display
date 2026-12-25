# The CYD desk display

"Cheap Yellow Display" (CYD) is a common name for an ESP32 board with a 2.8-inch touch screen, sold for around $10. It joins your Wi-Fi and asks the server for the numbers. It holds none of your provider keys.

## What to buy

- The **USB-C version**, board id `ESP32-2432S029`, with a 240×320 ILI9341 screen whose colours are inverted. For another revision, see [firmware/README.md](../firmware/README.md).
- A USB cable that carries data. A charging-only cable does not work.
- 2.4 GHz Wi-Fi. The ESP32 cannot use 5 GHz.

A case is optional. Two printed ones that fit are listed for the micro-USB `2432S028`. The USB-C board has the same shell, but compare the cut-out for the USB port with your board first:

- [Snap-fit case](https://makerworld.com/en/models/2233508-case-nerdminer-esp32-2432s028-snap-fit-cyd-2-8#profileId-2430391) (MakerWorld)
- [Screw-less case, printed without supports](https://makerworld.com/en/models/2342039-cyd-e32r28t-case-parametric-screw-less-support-fre#profileId-2560109) (MakerWorld)

It can stand upright or on its side. Choose which in Settings, Display.

![What is connected to what on the board](cyd-wiring.png)

## Install the firmware

### From the command line

In the project folder, on the computer you will plug the board into:

```bash
python -m pip install platformio "esptool>=5,<6"
npm run firmware:bundle
npm run flash -- --dry-run
npm run flash
```

`firmware:bundle` builds the images in `public/firmware/`. The dry run checks the image and shows the command without touching the board. `npm run flash` tells you when to hold the **BOOT** button.

This first installation can erase settings saved on the board. Later updates go over Wi-Fi and keep them.

### From a browser

The `flasher` workflow builds the firmware on GitHub and publishes a page with one install button, made with [ESP Web Tools](https://esphome.github.io/esp-web-tools/).

1. In the repository, set **Settings → Pages → Source** to **GitHub Actions**.
2. Run the workflow from the **Actions** tab.
3. Open the page in Chrome or Edge on a computer, plug in the board, and click **CONNECT & INSTALL**.

To see the page locally first:

```bash
npm run firmware:bundle && npm run flasher:site
npx serve dist/flasher-site
```

The script refuses to pack an image that was built while `firmware/include/secrets.h` existed, because your Wi-Fi password would end up in a public download.

## Connect it

1. The board shows a Wi-Fi network named `USAGE-MONITOR-XXXX` and its password. Join it with a phone or laptop.
2. A setup page opens by itself. If not, go to `http://192.168.4.1`.
3. Choose your 2.4 GHz network and enter its password.
4. Enter the server: its IP address as the **host**, port `43127`, and path `/api/device`. `localhost` does not work here, because that would mean the board itself.
5. If the server has a `DEVICE_TOKEN`, enter it as the device token. Tick **HTTPS** if the server uses it.
6. Set an **OTA password** of 8 to 32 characters. You need it to update the firmware from Settings.
7. Save. The board restarts and shows your feeds.

Reserve the server's address in your router, so it does not change.

[More about the setup page](../firmware/README.md#first-boot-captive-portal-onboarding), including its security.

## Use it

| Do this | To |
| --- | --- |
| Tap a feed | Open its page |
| Tap the top of a feed's page | Go back to all feeds |
| Tap the bottom of the screen | Go to the next page, or see what is wrong while it says `LINK LOST` |
| Press BOOT | Go to the next page |
| Hold BOOT for about a second | Turn automatic paging on or off |
| Hold BOOT for 10 seconds | Erase its settings and set it up again |

During quiet hours the screen is dark. A tap or a press wakes it for 30 seconds.

`OUT ~3:40PM` means a limit will run out at that time if you keep up the pace. It stands where the reset would be. Departures and Numerals count down to it instead, as in `OUT IN 46M`. It is red when it is less than a day away and will lock you out for a good part of the limit, and amber otherwise. A later day is named, as in `OUT ~TUE 5PM`. If the time belongs to another limit than the large number's, it says which, as in `M OUT ~THU 12AM` for the month. Numbers and bars take the same colours: amber or red past their marks, and sooner when the limit will not last at your pace. `STALE` means the server has had no new reading for that feed, and its page says for how long. `SIGN IN`, on Drawer Meters, means a program on the server has to be signed in again. `2 ALERTS` counts feeds that are at or over a mark, or on course to run out early. With no alerts, `1 TIGHT` counts feeds that will only just last, and `NOMINAL` means all is well.

### Runway on Drawer Meters

With three, five or seven feeds, Drawer Meters has a spare gauge, and firmware 0.7.0 or newer uses it for **Runway**: the first limit expected to fill before it resets, and about how long that takes. It can be another limit than the highest one on the dials. `OUT` means a limit is already reached. `NONE DUE` means no limit is on course to fill before it resets. `---` means there is no live reading to forecast from. Dimmed and idle feeds do not count.

### The light

It shows the worst level: the palette's own colour, then amber, then red. A faint amber blink now and then means the board lost the server.

## Updating the firmware

With an OTA password set, no cable is needed.

1. Run `npm run firmware:bundle`. It writes `public/firmware/usage-monitor-app.bin`.
2. Open Settings, Device, and choose that file. The server checks it first.
3. Enter the board's OTA password and send it.

The board installs the update after its next request. If the new firmware cannot reach the server within 10 minutes, the board goes back to the old one. The website password alone cannot install firmware.

[Details, limits and error messages](../firmware/README.md#web-firmware-updates-from-config)

## Building your own

[firmware/README.md](../firmware/README.md) covers PlatformIO, `secrets.h`, pins, controls and the light. When something does not work, see [troubleshooting](troubleshooting.md#the-cyd).
