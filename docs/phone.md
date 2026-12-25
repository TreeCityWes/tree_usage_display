# Phone display

`/display` is a full-screen view for a phone or tablet. It shows the same feeds as the CYD, in the face and palette chosen in Settings, Appearance. It needs no password. If the server has a `DEVICE_TOKEN`, sign in to the dashboard once in that phone's browser.

## Use a phone as a display

1. On the phone, open `http://<server address>:43127/display`.
2. In Chrome's menu, choose **Add to Home screen**. The icon opens the display full screen.
3. Tap the screen for the controls: **Look**, **Stay awake**, **Chime**, **Full screen** and **Dashboard**.

Browsers only allow **Stay awake** over HTTPS or on `localhost`. Over plain `http://`, set a long screen timeout on the phone instead, or run the server on the phone itself, as below. [HTTPS through Tailscale](security.md#reaching-it-from-outside-your-network) also works.

While it is open, the display:

- shifts by a few pixels every two minutes, so a still picture does not burn into an OLED screen,
- shows only a dim clock and the most urgent plan during quiet hours (tap to see the full display for 20 seconds),
- keeps the last readings when the server stops answering, with the time they were read, even after the page is reloaded,
- shows fewer movements if the phone asks for reduced motion.

## Move around

Swipe sideways, or press the left and right arrow keys, for one plan at a time. The display goes back to all plans after a minute.

## Give this phone its own look

Press and hold the screen, or tap it and choose **Look**. Swipe through the faces, pick a palette and choose the plans to show. **Use on this phone** changes only this browser. **Use everywhere** appears when you are signed in, and changes the face and palette of the other displays too. **Follow the server again** removes this phone's choices.

The same choices work in the address, for example `/display?face=almanac&theme=almanac-salmon&rotate=20`:

| Parameter | Meaning |
| --- | --- |
| `face` | The face to draw |
| `theme` | The palette, or `server` for the one in Settings |
| `feeds` | Feed ids to show, in order, separated by commas |
| `rotate` | Show the pages in turn, this many seconds each (5 to 3600) |
| `chrome=off` | Hide the header and footer |

## Messages

What its messages mean:

| Message | Meaning |
| --- | --- |
| `SYNCING` | It is waiting for the first answer from the server |
| `LINK LOST` | The server does not answer. The last readings stay on screen if there are any |
| `LOCKED` | The server has a device token. Sign in to the dashboard in this browser |
| `NO FEEDS` | No feed is connected yet |

## Run the server on an old Android phone

An old phone can replace the computer. It runs the server and shows the display, and a CYD can ask it for readings like any other server.

**1. Build the bundle on your computer.** Next.js has no build tools for Android, so the phone only runs the finished server.

```bash
npm install
npm run phone:bundle
```

This writes `dist/usage-monitor-phone.tar.gz`, about 5 MB.

**2. Run it on the phone.** Install [Termux](https://f-droid.org/packages/com.termux/) from F-Droid. The version in the Play Store is out of date. Copy the file to the phone's Download folder. Then, in Termux:

```bash
pkg update && pkg install nodejs-lts
termux-setup-storage
```

Allow access when the phone asks, then:

```bash
cp ~/storage/downloads/usage-monitor-phone.tar.gz ~
tar xzf usage-monitor-phone.tar.gz
sh usage-monitor/start.sh
```

Open `http://localhost:43127` in Chrome on the phone and claim it with the setup code that Termux shows.

Settings, keys and the password are kept in `~/usage-monitor-data`, outside the app folder. Unpacking a newer bundle keeps them. Environment variables go in `~/usage-monitor-data/.env`.

**3. Open the display** at `http://localhost:43127/display`. Other devices can use `http://<phone address>:43127/display`.

**4. Point the CYD at the phone**, if you have one. Enter the phone's IP address as the host in the CYD's setup. Reserve that address for the phone in your router, so it does not change.

**5. Keep it running.** Turn off battery optimisation for Termux in Android's settings, and leave the phone on its charger. `start.sh` asks Termux to keep the phone's processor awake.

> An old battery that charges for months can swell. Look at the phone now and then, and take the battery out if you can.

Feeds that use a key work the same on a phone. Claude, Codex and SuperGrok read a sign-in from the home folder of whoever runs the server. On a phone they only work if you signed in to those tools inside Termux.
