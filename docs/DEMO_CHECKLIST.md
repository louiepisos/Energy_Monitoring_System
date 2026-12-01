# Demo checklist (presentation laptop)

The presentation runs on a classmate's laptop, not the PC we developed on. Follow this in order.
Commands are for **Windows PowerShell**. Mac differences are at the bottom.

**On Windows, type `npm.cmd`, not `npm`.** Many laptops block plain `npm` in PowerShell with
"npm.ps1 cannot be loaded because running scripts is disabled". `npm.cmd` is the same program, works in
every terminal, and changes no settings.

**Mains safety:** the line splitter is rated **220 V, 15 A** (about 3,300 W), and the demo load is a
**650 W oven toaster** (about 3 A). One person handles the mains side, and the adviser has been told.
Plug in with the toaster **OFF**, and unplug the splitter before moving the clamp. Nothing is cut or opened.

---

## Part A: the day before (rehearsal, about 1 hour)

### 1. Get the code onto the laptop
- From GitHub: `git clone https://github.com/louiepisos/Energy_Monitoring_System.git`
  (or on GitHub: **Code > Download ZIP**, then unzip).
- Or copy the project folder with a USB stick. Leave out `backend/node_modules` and `backend/data`.

### 2. Install Node.js and Git
```
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```
Close and reopen the terminal, then check:
```
node -v
```
It must say **v22.13 or newer**. The Arduino IDE is only needed if you upload to the ESP32 from this laptop (step 6).

### 3. Set up the backend
```
cd <project folder>\backend
npm.cmd install
npm.cmd run users -- demo
```
- `npm.cmd install` may print `npm audit` warnings and "New major version of npm available". Ignore them.
  Don't run `npm audit fix` or update npm before the demo: either can change packages that already work.
- `demo` prints the passwords for `landlord`, `tenant-a`, `tenant-b`, `tenant-c` **once**. Keep them private
  (in a phone note, for example), and off the slides and GitHub.
  To pick your own: `npm.cmd run users -- passwd landlord YourPassword123`.

### 4. Phone hotspot
Turn on the phone hotspot and connect the laptop to it. Use the **same phone** on the day.
- The ESP32 needs **2.4 GHz**. On many phones: Hotspot settings > band > 2.4 GHz (or "Maximise Compatibility" on iPhone).
- Find the laptop's address on the hotspot: run `ipconfig` and read **IPv4 Address** under **Wireless LAN adapter Wi-Fi**
  (for example `192.168.43.120` or `172.20.10.3`). Write it down.

### 5. Start the backend and allow the firewall
```
npm.cmd start
```
When Windows asks about Node.js, tick **both Private and Public**, then click **Allow access**.
A phone hotspot usually counts as a *Public* network, so Public matters. **Don't click Cancel:** that makes
Windows block Node.js.

Check it:
- On the laptop, open http://localhost:3000 and log in as **landlord**.
- On the phone, open `http://<laptop IPv4 from step 4>:3000` in its browser. If the login page appears, the
  firewall is open, and the ESP32 will get through too.

If the phone can't open it, open PowerShell **as administrator** and run:
```
New-NetFirewallRule -DisplayName "Energy Monitor backend (TCP 3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private,Public
```
(A few phones can't open pages on their own hotspot's devices. If the firewall rule is in and the phone still
can't, go on to step 6: the ESP32's `HTTP 201` is the real test.)

### 6. Point the ESP32 at this laptop
Easiest from the PC we developed on: it already has the ESP32 board package, the USB driver and `secrets.h`.
Open `firmware/esp32-node/esp32-node.ino` in the Arduino IDE:
- **secrets.h** tab: the hotspot's name and password.
- **SERVER_URL**: `http://<laptop IPv4 from step 4>:3000/api/readings`
- Upload: hold **BOOT**, tap **EN** at "Connecting...", let go at "Writing at...", then tap **EN** after the upload.

To upload from this laptop instead: in the Arduino IDE, open the Boards Manager and install
**esp32 by Espressif Systems**, choose the board **ESP32 Dev Module** and the COM port that appears when the ESP32
is plugged in, and create `secrets.h` as the comments at the top of the sketch explain.

`secrets.h` is not on GitHub on purpose.

### 7. Full rehearsal
Do **Part B** once from start to finish, including the dashboard demo.
Check the Serial Monitor (115200 baud) shows `Connected. ESP32 IP: ...` and `HTTP 201` every 10 s,
and the dashboard shows Room A as **Live**.

### 8. Calibration: already done
`CALIBRATION = 2.06` was set on 2026-12-01 with the 650 W oven toaster. It read 315 W before and about 660 W
after, within 2% of its label. Nothing to do here, and **don't reopen the clamp**: the calibration assumes it
stays closed the way it is now.

If the toaster ever reads clearly wrong (not about 600-700 W), work out a new value with
`new CALIBRATION = 2.06 × 650 ÷ shown watts` and upload again. Only use the toaster or another steady heater
(kettle, rice cooker), never a fan: a fan sits at the sensor's noise floor.

---

## Part B: on the day (start in this order)

1. Phone hotspot **on**. Laptop connected to it. Run `ipconfig`: is the IPv4 Address the **same** as in Part A?
   If not, change `SERVER_URL` and upload again (Part A step 6).
2. Fresh demo data (this **deletes all readings on this laptop**, then gives rooms B and C a week of history up to now):
   ```
   cd <project folder>\backend
   npm.cmd run seed -- --clear --rooms=B,C
   ```
3. Terminal 1: `npm.cmd start` (leave it running).
4. Terminal 2 (live fake readings for B and C, leave it running):
   ```
   cd <project folder>\backend
   $env:SIM_ROOMS="B,C"; npm.cmd run simulate
   ```
5. Toaster **OFF**, on a heat-safe surface with nothing inside, plugged into the splitter. The clamp is on the
   splitter's **X1** window (`CLAMP_TURNS = 1` in the sketch), fully closed.
6. Power the ESP32. For the first 5 s it measures the noise (it zeroes itself like a kitchen scale), so the toaster
   must stay off until then.
7. Open http://localhost:3000, log in as **landlord**. Room A should say **Live** within about 30 seconds
   (WiFi, then the 5 s noise check, then the first reading 10 s later).

### What to show
The full script is in the speaker notes of the deck's "Live demo" slide. Short version:
1. **Overview**: three rooms, the real sensor vs simulated badges, bill split, forecast.
2. **Room A**: 0 W with nothing on. Turn the toaster's timer on: about 650 W within 10 s. Turn it back to 0:
   back to 0 W within 10 s.
3. **Switch-ons**: the detected appliance with its confidence (the new row can take up to 30 s to appear). It has
   never seen a toaster, so it may guess wrong. **Teach** it "Oven toaster" and show it marked **Taught**.
4. **Away mode** + **budget**: how a tenant gets warned.
5. Honest limits: one clamp sees only the room's total (appliance names are estimates until taught); watts assume a
   fixed 230 V; loads under about 70 W, like most fans, are lost in the sensor noise. Future work: one clamp per appliance.

---

## If something goes wrong

| What you see | Fix |
|---|---|
| PowerShell: `npm.ps1 cannot be loaded because running scripts is disabled` | Type `npm.cmd` instead of `npm` |
| Serial: `WiFi failed` | Hotspot name/password in `secrets.h`, or the hotspot is on 5 GHz only |
| Serial: `WARNING: ... different networks` | The laptop is not on the hotspot, or `SERVER_URL` has an old IP |
| Serial: `HTTP -1 ... Can't reach the backend` | `npm.cmd start` not running, or the firewall (Part A step 5, Public!) |
| Serial: `HTTP 401` | `DEVICE_KEY` differs between the sketch and the server |
| Room A shows watts with nothing on | Switch the toaster off and tap **EN** on the ESP32 to re-zero |
| Toaster reads clearly wrong (not about 600-700 W) | Unplug the splitter, check the clamp is closed around the X1 wire, plug in, tap **EN**. Still wrong: Part A step 8 |
| Rooms B and C empty | The simulator (Part B step 4) isn't running |
| Dashboard: "Offline · retrying" | `npm.cmd start` stopped; start it again |
| Upload stuck at `Connecting...` | Hold **BOOT**, tap **EN**, keep holding until `Writing at...` |

## If the laptop is a Mac
- Use plain `npm` (there's no `npm.cmd` on a Mac).
- Laptop address: `ipconfig getifaddr en0`
- Simulator: `SIM_ROOMS=B,C npm run simulate`
- Firewall: allow incoming connections for **node** when macOS asks (System Settings > Network > Firewall).
