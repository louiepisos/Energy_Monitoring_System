# Firmware (ESP32)

Both folders are Wokwi projects. In Wokwi, start a new ESP32 project (Arduino style),
paste `diagram.json` into the diagram tab and `sketch.ino` into the code tab, then press Play.

| Folder | What it simulates |
|---|---|
| `wokwi-rooms-forecast` | 3 rooms (potentiometers), an away-mode alert, a simulated bill forecast and CO2 |
| `wokwi-appliance-id` | One total power reading. It spots the jumps and works out which appliance switched on |

The real node will swap the potentiometers for the SCT-013-030 clamp (see `docs/WIRING.md`)
and send readings to the backend in the format from `docs/API_CONTRACT.md`.

If the Serial Monitor doesn't show up in Wokwi, add `"serialMonitor": { "display": "always" },`
right after the `"editor": "wokwi",` line in `diagram.json`.

## Real ESP32 (Arduino IDE)

Each sketch lives in its own folder, because the Arduino IDE joins every `.ino` in a folder into one sketch.

| Folder | What it does |
|---|---|
| `bias-test` | Step 1. Prints the raw value and volts on GPIO 33 every 0.5 s, to check the bias point is about 1.65 V. Works with the clamp unplugged, or plugged in with no current |
| `esp32-node` | The real node: zeroes the noise at start-up (appliance off), prints watts every 0.5 s, and POSTs a 10 s average to the backend as room A. Put the WiFi name and password in `secrets.h` (not on GitHub; the sketch explains how to make it) and the laptop's IP in `SERVER_URL` |

Open the `.ino` file, pick **ESP32 Dev Module** under Tools > Board, upload, then open the Serial Monitor at 115200 baud.
