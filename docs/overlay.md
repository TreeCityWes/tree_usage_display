# Stream overlay for OBS

Open `/overlay/studio` to build an overlay. Pick a layout, look at it over sample pictures, and copy the address and size into a **Browser** source in OBS. It needs OBS 31 or newer.

The overlay shows percentages and reset times, never dollar amounts.

## Options

`/overlay` draws on a transparent page. The studio writes these options into the address for you. An unknown value falls back to the default.

| Option | Values |
| --- | --- |
| `layout` | `bar` (default), `rail`, `corner`, `ticker`, `meter` |
| `theme` | A palette key such as `amber` or `meridian-bone`, or nine `rrggbb` colours joined with `-`. Default: the display's palette |
| `feeds` | Feed ids in order, such as `codex,claude`, up to eight. Default: the display's subscriptions |
| `bg` | `transparent` (default), `soft`, `solid` |
| `align` | `top`, `bottom`, `left`, `right`, `center` or a corner such as `top-left`, where the layout allows it |
| `scale` | `0.5` to `3` |
| `safe` | The canvas its margins are for: `1080` (default), `1440`, `2160`, or `off` for a source cropped to the overlay |
| `rotate` | Seconds per plan in `corner`, `ticker` and `meter`, from `3` to `120`, or `off` |
| `names`, `alerts` | `on` (default) or `off`. `alerts` are short notes when a mark is passed or a limit resets |
| `motion` | `auto` (default, follows the computer's reduced-motion setting), `full`, `off` |

## With a device token

An authorization rejection clears the last frame. If access changes, update the token and reload the source. A temporary network outage can still show the last reading.

If the server has a `DEVICE_TOKEN`, add this line to the source's **Custom CSS** in OBS, with your token:

```css
:root { --device-token: "..."; }
```

The page sends it as a header, so it never appears in an address. OBS keeps it as plain text in the scene collection. Use `DEVICE_TOKEN` there, never `QUOTA_TOKEN`, which can change settings.

## The older overlay

`/obs-treehouse-usage/treehouse-usage.html` still works as before. It cannot send a token.
