# How the hardware works

A plain-language guide to every part of the sensor node: what it does, why it's there, and how a reading
travels from the wire to the dashboard. It's handy for the presentation's questions. The short wiring
summary is in `docs/WIRING.md`.

## The big picture

```
appliance cord ──> line splitter (X1 window) ──> clamp senses the current
   ──> small voltage wave, lifted to sit on 1.65 V ──> ESP32 GPIO 33 measures it 23,400 times a second
   ──> ESP32 works out the watts ──> sends them over WiFi every 10 s ──> backend ──> dashboard
```

Mains electricity and our circuit **never touch**. The clamp works by magnetism, and everything on the
breadboard runs on 3.3 V from the laptop's USB port.

## The parts

### Line splitter (220 V, 15 A)
An appliance cord has two wires, and the current goes out through one and back through the other. If you clamp
the whole cord, the magnetic fields of the two wires cancel and the clamp reads almost zero. The line splitter is
a short adapter cord that brings **one** of the wires through a separate opening, the **X1 window**, so the clamp
can go around just that wire. Its **X10** window loops the wire 10 times to make small loads easier to see; we
use X1. It is rated 220 V and 15 A, so up to about 3,300 W. Nothing is cut or opened.

### SCT-013-030 current clamp ("30A 1V")
A current transformer that opens like a clothes peg. Alternating current in the wire makes a changing magnetic
field. The ring-shaped core inside the clamp collects that field, and a coil wound on the core turns it into a
small current. A resistor built into the clamp turns that into a voltage: **30 A in the wire gives 1 V out**, so
1 A gives about 33 mV.

- It only works with AC (alternating current), which is what wall outlets supply.
- It never touches the wire's metal.
- It must be **fully closed**. A small gap where the two halves meet weakens the signal, which is most likely why
  our first reading was about half the real value. We calibrated for that, so don't reopen the clamp before the demo.

### 3.5 mm jack and breakout board
The clamp ends in a headphone-style plug. The breakout board is a matching socket with four pins: **TIP**,
**RING1**, **RING2** and **SLEEVE**. The clamp's signal comes out between the **tip** and the **sleeve**; the two
ring pins aren't used. Because the clamp just plugs in, nothing on it is cut or soldered.

### Two 10 kΩ resistors (the voltage divider)
The clamp's output is an AC wave: it swings above **and below** 0 V. The ESP32 can only read voltages between 0
and 3.3 V, so the bottom half of the wave would be lost. Two equal resistors in a line between 3.3 V and ground
make a middle point at half the voltage, about **1.65 V** (we measured 1.67 V). The clamp's sleeve connects to
that middle point, so the whole wave swings around 1.65 V instead of 0 V, and both halves stay inside 0–3.3 V.
That middle point is called the **bias**.

### 10 µF capacitor
The bias should stay perfectly still, but with the resistors alone it wobbles with electrical noise. The capacitor
works like a small reservoir that holds the bias steady. It's an electrolytic capacitor, so it has a + leg and a −
leg: **+ goes to the bias** (row 44), **− (the leg next to the stripe) goes to ground** (row 48). Put in backwards,
it can be damaged.

### ESP32 (30-pin board)
The brain. It gets 5 V from USB and makes the 3.3 V that powers the divider (its **3V3** pin).

- Its **GPIO 33** pin is an analog input. It measures the voltage on it as a number from 0 to 4,095, about
  23,400 times a second, and uses the chip's factory calibration to turn those numbers into millivolts.
- GPIO 33 belongs to the chip's first analog converter, **ADC1**, which keeps working while WiFi is on (the second
  one, ADC2, is blocked by WiFi).
- It also has the WiFi radio that sends each reading to the laptop running the backend.

### Breadboard and jumper wires
On the breadboard, the five holes **a–e** of each numbered row are joined underneath, so parts in the same row are
connected. Our ESP32 is too wide for the breadboard, so it sits beside it and connects with female-to-male jumper wires.

## Our breadboard, row by row

| Row | What's in it | Its job |
|---|---|---|
| 40 | Wire from the ESP32's **3V3** pin, top leg of R1 | 3.3 V supply |
| 44 | Bottom of R1, top of R2, capacitor **+**, wire from the jack's SLEEVE | The **bias**, about 1.65 V |
| 48 | Bottom of R2, capacitor **−**, wire to the ESP32's **GND** | Ground |
| 52 | Jack **TIP**, wire to the ESP32's **GPIO 33** | The signal the ESP32 measures |
| 53, 54 | Jack RING1 and RING2 | Not used |
| 55 | Jack **SLEEVE**, wire to row 44 | Holds the clamp's signal on the bias |

```
ESP32 3V3 ── row 40 ──[ R1 10 kΩ ]── row 44 ──[ R2 10 kΩ ]── row 48 ── ESP32 GND
                                       │   bias ≈ 1.65 V          │
                                       ├──(+)[ 10 µF ](−)─────────┘
                                       │
                         jack SLEEVE ──┘ (row 55 to row 44)

jack TIP (row 52) ──────────────────────────────────────────── ESP32 GPIO 33
```

## From the wire to a number of watts

1. The appliance draws current through the splitter's X1 wire.
2. The clamp turns it into a voltage wave: 1 V for every 30 A.
3. The wave rides on the 1.65 V bias and reaches GPIO 33.
4. The ESP32 takes about 11,700 samples in half a second (30 cycles of the 60 Hz mains).
5. The average of those samples is just the bias, so it subtracts it. What's left is the wave.
6. It takes the **RMS** (square every sample, average them, take the square root) to get one number for the size of the wave.
7. Volts × 30 = amps, then × the calibration factor (2.06, found with a 650 W oven toaster).
8. Amps × 230 V gives watts. The voltage is a fixed setting because we have no voltage sensor.
9. The noise measured at start-up is subtracted, so an empty room reads 0 W.
10. Every 10 seconds, the average watts are sent over WiFi to the backend.

## Quick answers for questions

- **Is it safe?** The clamp only senses the magnetic field around one wire through the splitter. Our circuit
  never touches mains and runs on 3.3 V from USB.
- **Why lift the signal to 1.65 V?** The clamp's wave goes below 0 V, and the ESP32 can't read negative
  voltages. Sitting it on 1.65 V keeps the whole wave inside the 0–3.3 V the ESP32 can read.
- **What is the capacitor for?** It keeps the 1.65 V steady, so electrical noise doesn't move it.
- **Why GPIO 33?** It's on ADC1, which keeps working while WiFi is on.
- **Why do you need a line splitter?** A cord's two wires carry the current in opposite directions, so their
  fields cancel. The splitter lets the clamp go around just one wire.
- **Why calibrate?** Our first reading of a 650 W toaster was 315 W, about half, most likely from a small gap in
  the clamp. A factor of 2.06 fixes it; the toaster now reads about 660 W, within 2% of its label.
- **Why can't it see small loads?** Some electrical noise always reaches the sensor. Anything under about 70 W,
  like most fans, is too small to tell apart from that noise with one 30 A clamp.
