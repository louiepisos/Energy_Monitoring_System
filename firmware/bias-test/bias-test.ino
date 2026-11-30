// Energy Monitor - bias test (step 1 of the real node)
//
// Checks that GPIO 33 sees the bias point of the 10k/10k divider, about 1.65 V.
// Nothing touches mains. Keep the line splitter unplugged for this test.
//
// It works two ways:
//   a) GPIO 33 wired straight to the bias node, or
//   b) through the clamp: jack TIP -> GPIO 33, jack SLEEVE -> bias node.
//      With no current in the clamp, GPIO 33 reads the same bias voltage.
//
// Divider wiring:
//   ESP32 3V3 -> top of the divider (NOT VIN or 5V)
//   ESP32 GND -> bottom of the divider, and the capacitor's minus (striped) leg
//
// Upload, then open Tools > Serial Monitor and set it to 115200 baud.
// You should see a line about every half second, close to 1.65 V.

const int   ADC_PIN        = 33;     // ADC1 pin, so it keeps working later when WiFi is on
const int   SAMPLES        = 200;    // the ESP32 ADC is noisy, so average many readings
const int   PRINT_EVERY_MS = 500;    // one line about every half second
const float OK_LOW_V       = 1.55;   // a little wider than 1.60-1.70 V, because the
const float OK_HIGH_V      = 1.75;   //   ESP32 ADC itself can be off by about 0.05 V
const float WOBBLE_MAX_V   = 0.30;   // more wobble than this usually means a loose connection

void setup() {
  Serial.begin(115200);
  delay(500);
  analogReadResolution(12);                    // raw values go from 0 to 4095
  analogSetPinAttenuation(ADC_PIN, ADC_11db);  // lets the pin measure up to about 3.1 V
  Serial.println();
  Serial.println("Bias test on GPIO 33. Expect about 1.65 V.");
}

void loop() {
  long rawSum = 0;
  long mvSum  = 0;
  int  mvMin  = 10000;
  int  mvMax  = 0;

  for (int i = 0; i < SAMPLES; i++) {
    rawSum += analogRead(ADC_PIN);
    int mv = analogReadMilliVolts(ADC_PIN);  // uses the chip's factory calibration
    mvSum += mv;
    if (mv < mvMin) mvMin = mv;
    if (mv > mvMax) mvMax = mv;
    delayMicroseconds(100);
  }

  float volts  = (mvSum / (float)SAMPLES) / 1000.0;
  float wobble = (mvMax - mvMin) / 1000.0;
  int   raw    = rawSum / SAMPLES;

  Serial.printf("Bias: %.3f V   (raw %4d, wobble %.3f V)   ", volts, raw, wobble);

  if (wobble > WOBBLE_MAX_V) {
    Serial.println("JUMPING: GPIO 33 has no solid connection (loose wire, plug not fully in, or bad solder joint)");
  } else if (volts < 0.10) {
    Serial.println("ABOUT 0 V: the bias node has no 3.3 V, or GPIO 33 / SLEEVE is on the GND row");
  } else if (volts > 3.00) {
    Serial.println("ABOUT 3.3 V: the bias node has no GND, or GPIO 33 is on the 3V3 row");
  } else if (volts >= OK_LOW_V && volts <= OK_HIGH_V) {
    Serial.println("OK");
  } else {
    Serial.println("OFF: check both resistors are 10k (brown-black-orange) and sit in the right rows");
  }

  delay(PRINT_EVERY_MS);
}
