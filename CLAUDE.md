# Energy Monitor: notes for Claude

School project: an ESP32 with one SCT-013-030 clamp measures Room A's watts and posts them to a Node.js backend; rooms B and C are simulated. The presentation is on **Wednesday 2026-12-02 at 12 PM**, run from a classmate's laptop. To set that laptop up, follow `docs/DEMO_CHECKLIST.md`.

## Working with the user
- Hardware beginner. Explain what you will do before doing it, one step at a time, and say what success looks like.
- Windows. Never commit `firmware/esp32-node/secrets.h` (WiFi name and password) or `backend/data/`. Don't push straight to `main` (CONTRIBUTING.md).

## Mains safety
- The clamp goes around a window of an AC line splitter rated **220 V, 15 A max** (about 3,300 W). Nothing is cut or opened.
- The clamp is on the **X1** window with `CLAMP_TURNS = 1` (the team can't use X10). The calibration and demo load is a 650 W oven toaster (steady, resistive, well above the noise). Fans (about 40-70 W) sit at the noise floor, so don't demo with one.
- Team rule (docs/TASKS.md): one person handles the mains side, and the adviser is told first.
- Plug in with the appliance OFF; unplug the splitter before moving the clamp.

## ESP32 board
- 30-pin ESP32-D0WD-V3 board with a CH340 USB chip. Arduino IDE board: **ESP32 Dev Module** (package "esp32 by Espressif Systems").
- Automatic upload mode does NOT work on this board: at `Connecting...` hold **BOOT**, tap **EN**, let go of BOOT at `Writing at...`, then tap EN after the upload. Tapping EN alone only restarts the code already on the board.
- Wiring: 10k/10k divider from 3V3 to GND with 10 µF; bias node about 1.67 V. Jack SLEEVE goes to the bias node, TIP to GPIO 33 (ADC1).

## Firmware (`firmware/esp32-node/esp32-node.ino`)
- WiFi name and password go in `secrets.h` (gitignored; the sketch says how to create it). `SERVER_URL` = the backend laptop's IP on the same WiFi, port 3000.
- Posts a 10 s average to `POST /api/readings` as room A. At start-up it zeroes the noise for 5 s (appliance must be OFF), then follows slow drift while reading 0 W. Raw idle noise is about 0.15-0.52 A depending on the day; the 0 W cut-off is applied to raw clamp amps (MIN_AMPS 0.15), so with the calibration below, loads under about 70 W are lost in the noise.
- Calibrated 2026-12-01 with a 650 W oven toaster (both elements): it read 315 W, so `CALIBRATION = 2.06`.
- To recalibrate: new `CALIBRATION` = current `CALIBRATION` × known watts / shown watts, with a steady resistive load (toaster, kettle, rice cooker, hair dryer on heat), never a fan, charger or cycling iron. Don't reopen the clamp before the demo: 2.06 assumes its current closure.
- `firmware/bias-test/` prints the GPIO 33 voltage, for checking the wiring.

## Backend and dashboard
- `cd backend`, `npm install`, `npm start` (Node 22.13+). On a Windows laptop where PowerShell blocks `npm` ("running scripts is disabled", as on the presentation laptop), type `npm.cmd` instead. Dashboard: http://localhost:3000. Tests: `npm test`.
- Logins: `npm run users -- demo` (passwords are printed once). Demo data: `npm run seed -- --clear --rooms=B,C` (deletes ALL readings). Live B and C: `$env:SIM_ROOMS="B,C"; npm run simulate`.
- Windows firewall: allow inbound TCP 3000 on Private AND Public (phone hotspots usually count as Public). A non-admin shell can't read firewall rules with Get-NetFirewallRule; use `netsh advfirewall firewall show rule name=...`.
