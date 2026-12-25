# Drawer Meters bench check

Use the USB-C ESP32-2432S029 and the matching 0.7.0 server and firmware from this revision. These are checks to run on the panel. The automated tests cover geometry and logic. They cannot measure the glow through the case.

## Capture one loop

1. In `/config`, select **Drawer Meters** and landscape. Check that quiet hours are inactive. Leave **Full roster (QA)** off.
2. Set the camera at your usual seated angle. Keep the rear reflection and the **DEMO** label in frame. Lock exposure so changes in brightness are visible.
3. Turn demo mode on. Collectors and alerts pause. Let the panel synchronize, then record a complete 64-second loop without touching it. The time below is measured from the first 58% step. The fifth gauge is a simulated 50% reference.

| Seconds | Top left | Expected light | Runway |
| --- | --- | --- | --- |
| 0–8 | 58% | Slow theme-color breathing | NO ETA |
| 8–16 | 74% | Amber breathing | NO ETA |
| 16–24 | 84% | Amber breathing | NO ETA |
| 24–40 | 93% | Red pulses | Daily budget, ~6M, CLAUDE API |
| 40–64 | 3%, 8%, 14% | Back to theme color | NO ETA |

The display time is accelerated. The six-minute estimate is synthetic. The demo holds the overview from seconds 4 to 44 unless a manual press overrides it. Turn off auto-rotate to keep the overview for the entire take.

4. In a second take, tap once for the climbing feed's details. Hold a finger in place to check that only one advance occurs. Tap through the remaining providers to return. Runway has no extra detail page.
5. Turn demo mode off. Check one percentage **and its window** against the source after a successful collection. A missing estimate can mean short history, flat usage or a reset that arrives first. An expired CLI login should show **LOGIN** without raising a usage warning. Renew the session on the collector host and confirm the label clears after a successful reading.

## Find the light path before printing

Compare the bare board, the current case and a piece of folded white card behind the rear LED. Try a small frosted scrap between the reflection and the desk. Photograph the same warning step with fixed exposure in daylight and in a dim room. Check that the screen still dims when the ambient light falls and that the LED does not illuminate the sensor. Repeat in live mode because the demo raises nominal LED brightness and sets a backlight minimum.

## Dimensions for an original case

Measure this particular board in millimeters. Use the front view in landscape, with the USB edge marked. Set the origin at the upper left of the PCB and measure right and down. Label a matching rear photo so that left and right stay consistent.

| Feature | Record |
| --- | --- |
| Board | Width, height, thickness and corner radii |
| Display | Glass and active area offsets, widths, heights and rise above the PCB |
| Mounts | Each hole center and diameter, plus clear space for a support |
| Power | USB-C center, height, plug body size and room for the cable to bend |
| Light | RGB LED and ambient sensor centers, heights and any obstruction |
| Access | BOOT and RST locations and travel, SD slot, headers and tallest rear component |

Print a thin bezel test first. Check the entire active screen, corner touches, cable fit and button access before printing a full shell. Save the actual dimensions, material, print settings and fit photos with the final CAD.
