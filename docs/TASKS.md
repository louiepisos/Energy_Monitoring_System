# Tasks

Week 1 starts now (Oct 19-25) and we're aiming to finish before December, so we have about 6 weeks.
Everyone can start right away, because every task works with fake data or the simulator.
Turn each bullet into a GitHub Issue.

## Lead: backend and database (name: ______)
- [ ] Keep `docs/API_CONTRACT.md` accurate and approve any changes to it
- [ ] Review every pull request within a day
- [x] `GET /api/usage` (done, it's in `backend/src/server.js`)
- [x] `npm run seed`, a week of fake history to build against (see the README)
- [x] `GET /api/forecast` and `GET /api/bills` using the logic functions
- [x] `POST /api/away`, `GET /api/alerts`, `GET /api/series`
- [x] Login: landlord and tenant accounts (`npm run users`), tenants only see their own room
- [x] Budgets with warning and over-budget alerts
- [x] Appliance detection from total watts, with "Teach" names
- [ ] Telegram alerts (not built; alerts show on the dashboard)
- **Done when:** the dashboard can show usage, forecast, and bills from the API

## Firmware (name: ______)
- [ ] Run both Wokwi projects in `firmware/` and make sure you understand how they work
- [ ] Practice WiFi + HTTP POST in Wokwi (network name `Wokwi-GUEST`, no password).
      Send the reading payload to a free test URL like webhook.site to check the JSON format
- [ ] When the parts arrive: wire up the clamp using `docs/WIRING.md` and print the raw ADC readings
- [ ] Calibrate against a wattmeter or a lamp with a labeled wattage
- [ ] Post real readings to the backend with `"room": "A"`
- **Done when:** a real appliance on the clamp shows up as watts in the database

## Dashboard (name: ______)
- [x] Build it in `web/`. Start with `web/sample-readings.json`, you don't need the backend yet
- [x] Tenant view: my room's watts right now, usage today, bill so far, forecast
- [x] Landlord view: all rooms, and each room's share of the bill
- [x] Charts (Chart.js is fine). Make it obvious which rooms are simulated
- [x] Switch from the sample data to `GET /api/readings` once that's working (run `npm run seed` first so there's a week of data to look at)
- **Done when:** with `npm run simulate` running, the dashboard updates live

## Logic and alerts (name: ______)
- [x] `kwhFromReadings` is already written (Louie did it in `backend/src/logic/billing.js`). Read it and improve it if you find a problem
- [x] Write `splitBill` in the same file
- [x] Write `forecastBill` in `backend/src/logic/forecast.js`
- [x] Add tests for `splitBill` and `forecastBill` in `backend/test/` (`npm test`). The `kwhFromReadings` tests are there as an example
- [ ] Next: a Telegram bot that sends an alert message (needs `TELEGRAM_BOT_TOKEN`)
- [ ] Next: a simple anomaly rule (for example, a room using power all night). The seed data has a "forgotten appliance" in each room about once a week (`away` is true with something in `on`), so you can test against it
- [ ] Stretch: appliance identification, starting from `firmware/wokwi-appliance-id`
- **Done when:** the functions return the right numbers for the sample data and the tests pass

## Assembly, testing and docs (name: ______)
- [ ] Order the parts (the list is in the group chat) and keep track of delivery
- [ ] Sketch the dashboard screens in Figma and hand them to the dashboard person
- [ ] Write the test plan: 5 appliances, their labeled watts, and what the wattmeter says for each
- [ ] Start the documentation: problem, objectives, scope, block diagram, parts and costs, limitations
- [ ] When the parts arrive: help build the breadboard from `docs/WIRING.md` (low-voltage side only)
- [ ] Outline the pitch: problem, demo, results, limits
- **Done when:** there's a test log with real readings and a complete draft of the documentation

## Safety
This one matters. Only one person handles the mains side, and only with the line splitter cord.
Nobody cuts or opens any cord. Check with the adviser before testing on mains.
Take your time with the hardware.

## Later (only after the core works end to end)
Appliance identification, extra anomaly detection, a peso and CO2 report, more dashboard screens.
