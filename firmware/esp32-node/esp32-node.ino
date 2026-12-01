// Energy Monitor - real node (Room A)
// ESP32 + SCT-013-030 clamp (30 A = 1 V) on GPIO 33. Wiring: docs/WIRING.md
//
// At start-up it spends 5 s measuring the noise with nothing switched on, like a kitchen
// scale zeroing itself. So keep the appliance OFF when it starts (or tap EN to re-zero).
// The noise drifts slowly, so while the reading is 0 W the zero keeps following it.
// Then, twice a second, it measures the clamp's RMS current and turns it into watts.
// Every 10 s it prints the average, and when SEND_TO_SERVER is true it also sends it:
//   POST /api/readings  {"room":"A","watts":123.4,"on":[]}
// It leaves "away" out on purpose, so the backend uses the Away switch on the dashboard.
//
// Watts here = current x a fixed mains voltage. There is no voltage sensor, so it is an
// estimate. That's fine for a prototype, but say so in your documentation.

#include <WiFi.h>
#include <HTTPClient.h>

// Your WiFi name and password go in secrets.h (its own tab in the Arduino IDE), so they
// never end up on GitHub (.gitignore skips it). If secrets.h is missing, create it with:
//   #define SECRET_WIFI_SSID     "your wifi name"
//   #define SECRET_WIFI_PASSWORD "your wifi password"
#if __has_include("secrets.h")
#include "secrets.h"
#else
#define SECRET_WIFI_SSID     "YOUR_WIFI_NAME"
#define SECRET_WIFI_PASSWORD "YOUR_WIFI_PASSWORD"
#endif

// ---- WiFi and server ----
// For the presentation, change SERVER_URL to the presentation laptop's IP (ipconfig on
// that laptop) and put the phone hotspot's name and password in secrets.h.
const bool  SEND_TO_SERVER = true;
const char* WIFI_SSID      = SECRET_WIFI_SSID;
const char* WIFI_PASSWORD  = SECRET_WIFI_PASSWORD;
const char* SERVER_URL     = "http://192.168.100.206:3000/api/readings";  // your PC on Ethernet
const char* ROOM_CODE      = "A";
const char* DEVICE_KEY     = "change-me-device-key";  // must match DEVICE_KEY on the server

// ---- Sensor settings ----
const int   CLAMP_PIN          = 33;     // ADC1, keeps working while WiFi is on
const float MAINS_VOLTS        = 230.0;  // fixed estimate, there is no voltage sensor
const float AMPS_PER_VOLT      = 30.0;   // SCT-013-030: 30 A gives 1 V
const float CALIBRATION        = 2.06;   // 2026-12-01: 650 W oven toaster (both elements) read 315 W, so 650 / 315
const float DEFAULT_NOISE_AMPS = 0.43;   // used if the start-up check fails (idle was about 0.43 A on 2026-11-30)
const float MAX_NOISE_AMPS     = 1.0;    // more than this at start-up means something was switched on
const float NOISE_MARGIN       = 1.05;   // the zero sits 5% above the average noise
const float NOISE_FOLLOW_S     = 30.0;   // while it reads 0 W, the zero follows drift over about 30 s
const float MIN_AMPS           = 0.15;   // raw clamp amps after noise removal, before calibration: less counts as 0 W (about 70 W on X1)
const float CLAMP_TURNS        = 1.0;    // splitter window the clamp is on: 1 = X1, 10 = X10 (small loads only, max about 600 W)

const unsigned long SAMPLE_WINDOW_MS = 500;    // about 30 cycles of 60 Hz mains
const unsigned long ZERO_MS          = 5000;   // how long the start-up noise check listens
const unsigned long SEND_EVERY_MS    = 10000;  // one average every 10 s (the dashboard refreshes every 5 s)

bool  sending = false;                 // SEND_TO_SERVER, and the WiFi name has been filled in
float noiseAvg = DEFAULT_NOISE_AMPS;   // average noise current; set at start-up, then follows drift
float wattsSum = 0;
int   wattsCount = 0;
unsigned long lastSend = 0;
long  lastSampleCount = 0;

// Warns if the ESP32 and the server look like different networks. On a home router or a
// phone hotspot, the first three numbers of both IP addresses should match.
void checkSameNetwork() {
  String url = SERVER_URL;
  int start = url.indexOf("//") + 2;
  int end = url.indexOf(':', start);
  if (end < 0) end = url.indexOf('/', start);
  IPAddress server;
  if (!server.fromString(url.substring(start, end))) return;
  IPAddress me = WiFi.localIP();
  if (me[0] != server[0] || me[1] != server[1] || me[2] != server[2]) {
    Serial.printf("WARNING: the ESP32 (%s) and the server (%s) look like different networks.\n",
                  me.toString().c_str(), server.toString().c_str());
  }
}

void connectWifi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.printf("Connecting to WiFi \"%s\"", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  for (int i = 0; i < 40 && WiFi.status() != WL_CONNECTED; i++) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\nConnected. ESP32 IP: %s\n", WiFi.localIP().toString().c_str());
    checkSameNetwork();
  } else {
    Serial.println("\nWiFi failed: check the name and password in secrets.h (2.4 GHz WiFi only). Will try again.");
  }
}

// RMS current over one sample window, in amps, before noise removal and calibration.
// The clamp's signal rides on the ~1.65 V bias, so we subtract the average (the bias)
// and keep only the part that swings up and down.
float measureAmps() {
  double sum = 0, sumSq = 0;
  long n = 0;
  unsigned long start = millis();
  while (millis() - start < SAMPLE_WINDOW_MS) {
    double mv = analogReadMilliVolts(CLAMP_PIN);  // uses the chip's factory calibration
    sum += mv;
    sumSq += mv * mv;
    n++;
  }
  lastSampleCount = n;
  double mean = sum / n;                      // the bias point, in mV
  double variance = sumSq / n - mean * mean;  // how much it swings around the bias
  if (variance < 0) variance = 0;
  double rmsVolts = sqrt(variance) / 1000.0;
  return (float)(rmsVolts * AMPS_PER_VOLT);
}

// The kitchen-scale zero: with nothing switched on, listen for ZERO_MS and remember the
// average "current" the noise alone produced.
void measureNoise() {
  Serial.println("Measuring the noise for 5 s. Keep the appliance OFF...");
  float sum = 0, highest = 0;
  int n = 0;
  unsigned long start = millis();
  while (millis() - start < ZERO_MS) {
    float a = measureAmps();
    sum += a;
    n++;
    if (a > highest) highest = a;
  }
  if (highest > MAX_NOISE_AMPS) {
    noiseAvg = DEFAULT_NOISE_AMPS;
    Serial.printf("Noise check saw %.3f A, too high (is something switched on?). Using %.3f A instead.\n",
                  highest, noiseAvg);
  } else {
    noiseAvg = sum / n;
    Serial.printf("Noise: %.3f A (about %.0f fake watts). It is subtracted from now on.\n",
                  noiseAvg, noiseAvg * MAINS_VOLTS);
  }
}

// Takes the noise out. Noise and real current add like the two short sides of a
// right triangle, so we subtract their squares: sqrt(measured^2 - noise^2).
float removeNoise(float measuredAmps) {
  float noise = noiseAvg * NOISE_MARGIN;
  float sq = measuredAmps * measuredAmps - noise * noise;
  return sq > 0 ? sqrt(sq) : 0;
}

// Says in plain words what the backend's reply means.
void explainResult(int code) {
  if (code == 201)      Serial.println("  Saved by the backend.");
  else if (code < 0)    Serial.printf("  Can't reach the backend at %s. Is npm start running? Firewall allowed? Same network?\n", SERVER_URL);
  else if (code == 401) Serial.println("  Wrong device key: DEVICE_KEY here must match DEVICE_KEY on the server.");
  else if (code == 404) Serial.println("  Unknown room: ROOM_CODE must be a room in the database (A, B or C).");
  else if (code == 400) Serial.println("  The backend rejected the data (see docs/API_CONTRACT.md).");
  else                  Serial.println("  Unexpected reply from the backend.");
}

void sendReading(float watts) {
  connectWifi();
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.begin(SERVER_URL);
  http.setConnectTimeout(3000);  // don't hang for long if the laptop can't be reached
  http.setTimeout(3000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", DEVICE_KEY);
  String body = String("{\"room\":\"") + ROOM_CODE + "\",\"watts\":" + String(watts, 1) + ",\"on\":[]}";
  int code = http.POST(body);
  Serial.printf("Sent %s -> HTTP %d\n", body.c_str(), code);
  explainResult(code);
  http.end();
}

void setup() {
  Serial.begin(115200);
  delay(500);
  analogReadResolution(12);
  analogSetPinAttenuation(CLAMP_PIN, ADC_11db);  // reads up to about 3.1 V
  Serial.println();
  Serial.println("Energy Monitor node, room A. Clamp on GPIO 33.");
  Serial.printf("Set for the splitter's X%g window: readings are divided by %g.\n", CLAMP_TURNS, CLAMP_TURNS);

  measureAmps();  // one practice window, to check how fast we sample
  Serial.printf("Sampling about %ld times per second\n", lastSampleCount * 1000 / (long)SAMPLE_WINDOW_MS);

  sending = SEND_TO_SERVER;
  if (!SEND_TO_SERVER) {
    Serial.println("SEND_TO_SERVER is false: printing only, no WiFi.");
  } else if (String(WIFI_SSID) == "YOUR_WIFI_NAME") {
    Serial.println("WiFi name not set: type it in the secrets.h tab, then upload again. Printing only for now.");
    sending = false;
  } else {
    connectWifi();  // connect first, so the noise check includes any noise from WiFi
  }
  measureNoise();
  lastSend = millis();
}

void loop() {
  float measured = measureAmps();                    // what the clamp sees; takes SAMPLE_WINDOW_MS
  float clampAmps = removeNoise(measured);           // still in raw clamp amps, like the noise
  if (clampAmps < MIN_AMPS) {
    clampAmps = 0;
    // It reads 0 W, so what we measured is noise: let the zero follow its slow drift.
    // (When an appliance shows up, this stops, so a real load is never zeroed away.)
    if (measured < MAX_NOISE_AMPS) {
      noiseAvg += (measured - noiseAvg) * ((SAMPLE_WINDOW_MS / 1000.0) / NOISE_FOLLOW_S);
    }
  }
  float amps = clampAmps * CALIBRATION / CLAMP_TURNS;  // calibrate; the X10 window loops the wire 10 times
  float watts = amps * MAINS_VOLTS;

  Serial.printf("Measured %.3f A  |  real current %.3f A  ->  %.1f W\n", measured, amps, watts);

  wattsSum += watts;
  wattsCount++;
  if (millis() - lastSend >= SEND_EVERY_MS) {
    float average = wattsSum / wattsCount;
    Serial.printf("--- average over the last %lu s: %.1f W  (noise now %.3f A) ---\n",
                  SEND_EVERY_MS / 1000, average, noiseAvg);
    if (sending) sendReading(average);
    wattsSum = 0;
    wattsCount = 0;
    lastSend = millis();
  }
}
