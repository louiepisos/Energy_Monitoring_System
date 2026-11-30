# API contract

Everything else builds on this, so **don't change it without telling Louie**.
The firmware, backend, dashboard, and logic all depend on it.

Base URL while developing: `http://localhost:3000`
(the ESP32 uses `http://<laptop-ip>:3000` as long as it's on the same WiFi).

## Logging in

Everything under `/api` needs a login except `GET /api/health`, `POST /api/login`, and `POST /api/readings` (which uses a device key instead).

- `POST /api/login` with `{"username":"...","password":"..."}` sets a cookie and returns `{ "username", "role", "room" }`.
- `POST /api/logout` clears it. `GET /api/me` says who is logged in.
- A **tenant** can only use their own room (`403` for other rooms). The **landlord** can use everything, including `/api/bills`.
- Accounts are made with `npm run users` (see the top of `backend/scripts/users.js`).

## Reading payload (ESP32 / simulator -> backend)

Send the header `x-device-key: <DEVICE_KEY>` with every reading. The key is set with the `DEVICE_KEY` environment variable on the server (default `change-me-device-key`, fine for development only).


```json
{ "room": "A", "watts": 135.4, "away": false, "on": ["Fan"] }
```

| Field | Type | What it means |
|---|---|---|
| `room` | string | Room code. Has to exist in the `rooms` table (A, B, C are already there) |
| `watts` | number, 0 or more | Power right now, from the clamp |
| `away` | boolean | `true` when the tenant is away (away mode) |
| `on` | array of strings | Appliances the node thinks are on. `[]` if it doesn't know |

The server adds the time (`recorded_at`, in UTC).

## Endpoints

| Status | Method and path | What it does |
|---|---|---|
| Done | `GET /api/health` | `{ "ok": true }` |
| Done | `GET /api/rooms` | Lists the rooms. `is_simulated` is true for fake nodes |
| Done | `POST /api/readings` | Saves a reading. `201 {"id": 1}`. `400` for bad data, `404` for an unknown room |
| Done | `GET /api/readings?room=A&limit=50` | Newest first. `limit` defaults to 100, max 1000 |
| Done | `GET /api/usage?room=A&from=...&to=...` | kWh, cost, and CO2 for one room over a period. Details below |
| Done | `GET /api/forecast?room=A` | Month-to-date kWh and bill, plus the forecast for the end of the month |
| Done | `GET /api/bills?total=2500` | Bill split by room, in proportion to kWh. `total` (the real bill) is optional; without it the estimate is kWh x rate |
| Done | `POST /api/away` | Body `{"room":"A","away":true}`. Sets the away switch. If a node leaves `away` out of its reading, the server uses this switch |
| Done | `GET /api/alerts` | Current alerts. `left_on`: away mode but using more than the usual always-on load for 10 readings in a row. `budget_warning` / `budget_over`: from the room's budget |
| Done | `GET /api/series?room=A&hours=24&bucket=15` | Average watts per bucket, for charts |
| Done | `GET /api/daily?room=A&days=7` | kWh and cost per Philippine day |
| Done | `GET /api/budget?room=A` | `{ budget, spent, forecast, status, pct_spent, remaining }`. `status` is `none`, `ok`, `warning` (80% spent or forecast over budget) or `over` |
| Done | `POST /api/budget` | `{"room":"A","amount":1500}`. `amount: null` removes the budget |
| Done | `GET /api/appliances?room=A&hours=24` | Detected switch-ons: start, end, watts, best guess with confidence, other candidates. `on_now` = still on. An estimate |
| Done | `GET /api/labels?room=A` | Appliance names the tenant taught |
| Done | `POST /api/labels` | `{"room":"A","name":"Ate Mia aircon","watts":870}` |
| Done | `DELETE /api/labels/:id` | Forget a taught name |

## A reading in the response

```json
{ "id": 9, "room": "B", "watts": 61.3, "away": false, "on": [], "recorded_at": "2026-10-17 19:16:27" }
```

## Usage response

`GET /api/usage?room=B&from=2026-10-01&to=2026-10-18`

```json
{ "room": "B", "from": "2026-10-01 00:00:00", "to": "2026-10-19 00:00:00",
  "readings": 1520, "kwh": 12.3456, "rate": 12, "cost": 148.15, "co2_kg": 8.642 }
```

- `from` and `to` are UTC. If `to` is just a date (`2026-10-18`), that whole day is included.
- If you leave out `from` and `to`, it uses the last 24 hours.
- kWh is worked out from the average watts between each pair of readings. If the gap between two readings is longer than 5 minutes, we assume the node was offline and skip it.
- `rate` and `co2_kg` use placeholder numbers (12 PHP/kWh and 0.7 kg CO2/kWh). They live in `backend/src/config.js`.

`web/sample-readings.json` has fake data in this exact shape. Use it until the backend is ready.

## Billing cycle

The cycle is the calendar month in Philippine time. If there is less than a month of data, the forecast counts only the days that have data. `splitBill` spreads shared loads in proportion to each room's own kWh.

## How appliance detection works

The clamp only sees the room's TOTAL watts. When an appliance switches on, the total jumps by about its watts, and it drops by the same amount when it switches off. `backend/src/logic/appliances.js` finds those jumps, pairs each "on" with an "off", and compares the watts and the running time with a table of typical appliances. Names a tenant taught are tried first.

Limits: appliances with similar watts (iron, microwave, a big fan heater) are easy to confuse, and two appliances switched on in the same minute look like one. `npm run eval` checks the accuracy on the fake data, where the seed script knows what was really on.
