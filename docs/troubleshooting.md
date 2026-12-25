# Troubleshooting

The Guide in the app (`/guide#trouble`) covers the everyday questions. This page has the rest.

## The numbers

**A feed is stale.** The dashboard says which provider stopped, since when, why, and what to do. So does [`/api/health`](api.md#get-apihealth). The server tries again by itself, at first after 1 to 10 minutes and later every 30. A new key or sign-in is tried at once. To try one provider now, use [`POST /api/collect`](api.md#post-apicollect).

**A feed says `WAITING` or `--`.** It is set up, but has had no good reading yet. Settings, Feeds shows what the provider answered.

**A number does not match the provider's page.** Check that you compare used with used, the same limit, and the same account. Readings are up to three minutes old. For dollar feeds, the percent is measured against the budget you set.

**Claude or Codex works with `npm run dev` but not in Docker.** The container cannot see the sign-ins in your home folder. Run the server with Node.js.

## The CYD

**`LINK LOST`, or `LINK DOWN` on older firmware.** The board cannot get readings. The bottom left of its screen gives the cause, and a tap there says what to do. Older firmware shows a code instead:

| Screen | Older code | Meaning |
| --- | --- | --- |
| `NO WI-FI` | | The board is not on your network. Check the router |
| `NO SERVER` | `http -1` | No answer. Check that the server runs, that the address saved in the board is still right, and that the server's firewall allows incoming TCP port `43127`. On Windows, a network marked "Public" often blocks it |
| `BAD TOKEN` | `http 401` | The server has a `DEVICE_TOKEN` and the board's does not match |
| `BAD TOKEN` | `http 403` | The server refused the host name, or something in front of the server did. Use the IP address, or add the name to `ALLOWED_HOSTS` |
| `NOT FOUND` | `http 404` | Something answered, but not this server. Check the address and the path, `/api/device` |
| `BAD REPLY` | `http -99` | The answer was cut short or was not what the board expected |

To change the saved address, hold BOOT for 10 seconds and set the board up again.

**`wifi join failed`.** The Wi-Fi password is wrong, or the network is 5 GHz only. The setup page opens again with your server settings filled in.

**`Wrong boot mode detected (0x13)` while flashing.** The board was not ready. Hold **BOOT**, tap **RESET**, and keep holding BOOT until the program prints `Connected`.

**Flashing finds no port, or the wrong one.** Look for the CH340 USB serial port in Device Manager on Windows, with `ls /dev/tty.*` on macOS, or `ls /dev/ttyUSB*` on Linux. Then name it, for example:

```bash
pio run -d firmware -e cyd -t upload --upload-port COM4
```

**White or inverted colours, or a failed update.** See [the firmware guide](../firmware/README.md#troubleshooting).

## The server

**The page answers "Host not allowed".** You opened it by a name the server does not know. Use the IP address, or add the name to `ALLOWED_HOSTS` and restart.

**I forgot the password.** See [First visit](security.md#first-visit).

**`npm run typecheck` says `Cannot find name 'LayoutProps'`.** Next.js has not written its types yet. Run `npx next typegen` once.

**The development server warns about cross-origin requests.** Start it with the other computer's address:

```bash
ALLOWED_DEV_ORIGINS=192.168.1.90 npm run dev
```

The normal build and Docker do not need this.
