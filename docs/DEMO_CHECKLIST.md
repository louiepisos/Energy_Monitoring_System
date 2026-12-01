# Demo checklist (presentation laptop)

The presentation runs on a classmate's laptop, not the PC we developed on. Follow this in order.
Commands are for **Windows PowerShell**. Mac differences are at the bottom.

**Safety first:** the clamp only goes on a real appliance if the line splitter is confirmed for
**220 V** and its current rating covers the appliance (watts ÷ 220 = amps; a 1000 W iron is about 4.5 A),
**and** the adviser said OK. Until then, demo with the splitter unplugged (the room shows 0 W).

---

## Part A: the day before (rehearsal, about 1 hour)

### 1. Get the code onto the laptop
- From GitHub: `git clone https://github.com/louiepisos/Energy_Monitoring_System.git`
  (or on GitHub: **Code > Download ZIP**, then unzip). Make sure the latest work has been pushed first.
- Or copy the project folder with a USB stick. Leave out `backend/node_modules` and `backend/data`.

### 2. Install Node.js
Install the **LTS** version from https://nodejs.org, then check it in PowerShell:
```
node -v
```
It must say **v22.13 or newer**.

### 3. Set up the backend
```
cd <project folder>\backend
npm install
npm run users -- demo
```
`demo` prints the passwords for `landlord`, `tenant-a`, `tenant-b`, `tenant-c` **once**. Write them down.
(To pick your own: `npm run users -- passwd landlord YourPassword123`.)

### 4. Phone hotspot
Turn on the phone hotspot and connect the laptop to it. Use the **same phone** on the day.
- The ESP32 needs **2.4 GHz**. On many phones: Hotspot settings > band > 2.4 GHz (or "maximise compatibility" on iPhone).
- Find the laptop's address on the hotspot: run `ipconfig` and read **IPv4 Address** under **Wireless LAN adapter Wi-Fi**
  (for example `192.168.43.120`). Write it down.

### 5. Start the backend and allow the firewall
```
npm start
```
When Windows asks about Node.js, tick **both Private and Public**, then **Allow access**.
A phone hotspot usually counts as a *Public* network, so Public matters.
If no pop-up appears, open PowerShell **as administrator** and run:
```
New-NetFirewallRule -DisplayName "Energy Monitor backend (TCP 3000)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private,Public
```

### 6. Point the ESP32 at this laptop
On the PC with the Arduino IDE, open `firmware/esp32-node/esp32-node.ino`:
- **secrets.h** tab: the hotspot's name and password.
- **SERVER_URL**: `http://<laptop IPv4 from step 4>:3000/api/readings`
- Upload (hold **BOOT**, tap **EN** at "Connecting...", let go at "Writing at...").

`secrets.h` is not on GitHub on purpose. If it's missing, the sketch explains how to create it.

### 7. Full rehearsal
Do **Part B** once from start to finish, including the dashboard demo.
Check the Serial Monitor (115200 baud) shows `Connected. ESP32 IP: ...` and `HTTP 201` every 10 s,
and the dashboard shows Room A as **Live**.

### 8. Calibrate (only if the splitter is cleared, see Safety)
Use an appliance with a known wattage (a plug-in wattmeter is best; a label is only roughly right).
Big loads give the most accurate result (about 1000 W). Read the steady watts on the dashboard, then set
`CALIBRATION = known watts ÷ shown watts` in `esp32-node.ino` (example: 1000 ÷ 920 = 1.087) and upload again.
With only a fan, keep `CALIBRATION = 1.0`: a fan's label is its maximum and motors read a little high without a voltage
sensor, so just note the shown watts next to the label as a sanity check.

---

## Part B: on the day (start in this order)

1. Phone hotspot **on**. Laptop connected to it. Run `ipconfig`: is the IPv4 Address the **same** as in Part A?
   If not, change `SERVER_URL` and upload again (Part A step 6).
2. Fresh demo data (this **deletes all readings on this laptop**, then gives rooms B and C a week of history up to now):
   ```
   cd <project folder>\backend
   npm run seed -- --clear --rooms=B,C
   ```
3. Terminal 1: `npm start` (leave it running).
4. Terminal 2 (live fake readings for B and C, leave it running):
   ```
   cd <project folder>\backend
   $env:SIM_ROOMS="B,C"; npm run simulate
   ```
5. Power the ESP32 with the **appliance OFF**. For 5 s it measures the noise (it zeroes itself like a kitchen scale).
   The fan goes on the splitter's **X1** window (`CLAMP_TURNS = 1` in the sketch). Use its **highest speed**, or two fans
   through a power strip plugged into the splitter, so it stands clear of the sensor's noise.
6. Open http://localhost:3000, log in as **landlord**. Room A should say **Live** within about 30 seconds
   (WiFi, then the 5 s noise check, then the first reading 10 s later).

### What to show (suggestion)
1. **Overview**: three rooms, the real sensor vs simulated badges, bill split, forecast.
2. **Room A**: live watts from the real clamp. If cleared for mains, switch the appliance on; the watts jump within about 10 s.
3. **Switch-ons**: the detected appliance with its confidence, then **Teach** it a name, and show it marked **Taught**.
4. **Away mode** + **budget**: how a tenant gets warned.
5. Honest limits: one clamp sees only the room's total (appliance names are estimates until taught); watts assume a
   fixed voltage; loads below about 35-50 W are lost in the sensor noise. Future work: one clamp per appliance.

---

## If something goes wrong

| What you see | Fix |
|---|---|
| Serial: `WiFi failed` | Hotspot name/password in `secrets.h`, or the hotspot is on 5 GHz only |
| Serial: `WARNING: ... different networks` | The laptop is not on the hotspot, or `SERVER_URL` has an old IP |
| Serial: `HTTP -1 ... Can't reach the backend` | `npm start` not running, or the firewall (Part A step 5, Public!) |
| Serial: `HTTP 401` | `DEVICE_KEY` differs between the sketch and the server |
| Room A shows watts with nothing on | Switch the appliance off and tap **EN** on the ESP32 to re-zero |
| Rooms B and C empty | The simulator (Part B step 4) isn't running |
| Dashboard: "Offline · retrying" | `npm start` stopped; start it again |
| Upload stuck at `Connecting...` | Hold **BOOT**, tap **EN**, keep holding until `Writing at...` |

## If the laptop is a Mac
- Laptop address: `ipconfig getifaddr en0`
- Simulator: `SIM_ROOMS=B,C npm run simulate`
- Firewall: allow incoming connections for **node** when macOS asks (System Settings > Network > Firewall).
