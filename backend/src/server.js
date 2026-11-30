const express = require('express');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');
const config = require('./config');
const auth = require('./auth');
const { kwhFromReadings, splitBill } = require('./logic/billing');
const { forecastBill } = require('./logic/forecast');
const { detectAppliances } = require('./logic/appliances');
const { budgetStatus } = require('./logic/budget');

const app = express();
app.use(express.json());

// A JSON body that can't be read gets a clean 400 instead of an HTML error page
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'the request body is not valid JSON' });
  next(err);
});

// Posts must be JSON. A web page on another site can't send JSON with our cookie, so this
// also stops cross-site form tricks.
app.use((req, res, next) => {
  if (req.method === 'POST' && !req.is('json')) return res.status(415).json({ error: 'send JSON (Content-Type: application/json)' });
  next();
});

// Serves the dashboard from the /web folder at http://localhost:3000
app.use(express.static(path.join(__dirname, '..', '..', 'web')));

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const findRoom = db.prepare('SELECT id, code FROM rooms WHERE code = ?');
const selectAway = db.prepare('SELECT away FROM room_state WHERE room_id = ?');
const insertReading = db.prepare(
  'INSERT INTO readings (room_id, watts, away, appliances) VALUES (?, ?, ?, ?)'
);

// Reads "2026-10-01", "2026-10-01 08:00:00" or "2026-10-01T08:00:00Z" (all UTC).
// Returns a Date if it parses, undefined if the format is wrong.
function parseTime(value) {
  let s = String(value).trim().replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) s += 'Z';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
const toDbTime = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;

const TZ_OFFSET_MS = 8 * 60 * 60 * 1000; // Philippine time
const DAY_MS = 24 * 60 * 60 * 1000;

// Remembers a result for a few seconds, so many dashboards refreshing don't repeat heavy queries
const memo = new Map();
function cached(key, ttlMs, fn) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = fn();
  memo.set(key, { at: Date.now(), value });
  return value;
}

// ---------------------------------------------------------------------------
// Login and permissions
// ---------------------------------------------------------------------------
const findUserByName = db.prepare(
  `SELECT u.id, u.username, u.password_hash, u.role, u.room_id, r.code AS room_code
   FROM accounts u LEFT JOIN rooms r ON r.id = u.room_id WHERE u.username = ?`
);
const findUserById = db.prepare(
  `SELECT u.id, u.username, u.role, u.room_id, r.code AS room_code
   FROM accounts u LEFT JOIN rooms r ON r.id = u.room_id WHERE u.id = ?`
);
const publicUser = (u) => ({ username: u.username, role: u.role, room: u.room_code || null });

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'username and password are required' });
  }
  const key = `${req.ip}|${username.toLowerCase()}`;
  if (auth.tooManyAttempts(key)) {
    return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
  }
  const user = findUserByName.get(username);
  const ok = auth.verifyPassword(password, user ? user.password_hash : auth.DUMMY_HASH) && !!user;
  if (!ok) {
    auth.recordFailure(key);
    return res.status(401).json({ error: 'Wrong username or password' });
  }
  auth.clearFailures(key);
  auth.setSessionCookie(res, auth.signToken({ uid: user.id }));
  res.json(publicUser(user));
});

app.post('/api/logout', (req, res) => {
  auth.clearSessionCookie(res);
  res.json({ ok: true });
});

// Anything below this line needs a logged-in user (except the device endpoint, which uses a key)
function requireUser(req, res, next) {
  const payload = auth.verifyToken(auth.readCookie(req, auth.COOKIE));
  const user = payload && findUserById.get(payload.uid);
  if (!user) return res.status(401).json({ error: 'please log in' });
  req.user = user;
  next();
}
function requireLandlord(req, res, next) {
  if (req.user.role !== 'landlord') return res.status(403).json({ error: 'only the landlord can do this' });
  next();
}

// Looks up a room AND checks the user may see it. Sends the error and returns null if not.
function roomFor(req, res, code) {
  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'room is required, e.g. ?room=A' });
    return null;
  }
  if (req.user.role === 'tenant' && req.user.room_code !== code) {
    res.status(403).json({ error: 'you can only see your own room' });
    return null;
  }
  const found = findRoom.get(code);
  if (!found) {
    res.status(404).json({ error: `unknown room "${code}"` });
    return null;
  }
  return found;
}

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.get('/api/me', requireUser, (req, res) => res.json(publicUser(req.user)));

// ---------------------------------------------------------------------------
// Readings
// ---------------------------------------------------------------------------

// The ESP32 (or the simulator) posts readings here with the device key. See docs/API_CONTRACT.md
function deviceKeyOk(req) {
  const given = Buffer.from(String(req.headers['x-device-key'] || ''));
  const wanted = Buffer.from(config.DEVICE_KEY);
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}

app.post('/api/readings', (req, res) => {
  if (!deviceKeyOk(req)) return res.status(401).json({ error: 'missing or wrong x-device-key header' });

  // If the node leaves "away" out, we use the away switch from the dashboard.
  const { room, watts, on = [] } = req.body || {};
  let away = (req.body || {}).away;

  if (typeof room !== 'string' || typeof watts !== 'number' || !Number.isFinite(watts) || watts < 0) {
    return res.status(400).json({ error: 'room (string) and watts (number, 0 or more) are required' });
  }
  if ((away !== undefined && typeof away !== 'boolean') || !Array.isArray(on) || !on.every((s) => typeof s === 'string')) {
    return res.status(400).json({ error: 'away must be true/false and on must be an array of strings' });
  }

  const found = findRoom.get(room);
  if (!found) return res.status(404).json({ error: `unknown room "${room}"` });

  if (away === undefined) away = !!selectAway.get(found.id)?.away;
  const info = insertReading.run(found.id, watts, away ? 1 : 0, JSON.stringify(on));
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

// Everything below needs a logged-in user
app.use('/api', requireUser);

app.get('/api/rooms', (req, res) => {
  const rooms = db
    .prepare(
      `SELECT r.id, r.code, r.name, r.is_simulated, COALESCE(s.away, 0) AS away
       FROM rooms r LEFT JOIN room_state s ON s.room_id = r.id ORDER BY r.code`
    )
    .all()
    .filter((r) => req.user.role === 'landlord' || r.code === req.user.room_code);
  res.json(rooms.map((r) => ({ ...r, is_simulated: !!r.is_simulated, away: !!r.away })));
});

// Newest readings first. Optional: ?room=A&limit=50  (tenants only get their own room)
app.get('/api/readings', (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 1000);
  let room = req.query.room;
  if (req.user.role === 'tenant') room = room || req.user.room_code;
  if (room && !roomFor(req, res, room)) return;

  const sql = `
    SELECT r.id, rm.code AS room, r.watts, r.away, r.appliances, r.recorded_at
    FROM readings r JOIN rooms rm ON rm.id = r.room_id
    ${room ? 'WHERE rm.code = ?' : ''}
    ORDER BY r.id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...(room ? [room, limit] : [limit]));

  res.json(
    rows.map((row) => ({
      id: row.id,
      room: row.room,
      watts: row.watts,
      away: !!row.away,
      on: JSON.parse(row.appliances),
      recorded_at: row.recorded_at,
    }))
  );
});

// ---------------------------------------------------------------------------
// Usage: kWh and cost for one room over a period
// Example: /api/usage?room=B&from=2026-10-01&to=2026-10-18
// If you leave out from/to, it uses the last 24 hours.
// If "to" is just a date (2026-10-18), that whole day is included.
// ---------------------------------------------------------------------------
const selectForUsage = db.prepare(
  `SELECT watts, recorded_at FROM readings
   WHERE room_id = ? AND recorded_at >= ? AND recorded_at <= ?
   ORDER BY recorded_at ASC, id ASC`
);

app.get('/api/usage', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;

  const badTime = { error: 'from/to must look like 2026-10-01 or 2026-10-01T08:00:00Z' };

  let to = req.query.to ? parseTime(req.query.to) : new Date();
  if (!to) return res.status(400).json(badTime);
  if (req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to)) {
    to = new Date(to.getTime() + DAY_MS); // include the whole day
  }

  const from = req.query.from ? parseTime(req.query.from) : new Date(to.getTime() - DAY_MS);
  if (!from) return res.status(400).json(badTime);
  if (from > to) return res.status(400).json({ error: 'from must be before to' });

  const rows = selectForUsage.all(found.id, toDbTime(from), toDbTime(to));
  const kwh = kwhFromReadings(rows, { maxGapSeconds: config.MAX_GAP_SECONDS });

  res.json({
    room: found.code,
    from: toDbTime(from),
    to: toDbTime(to),
    readings: rows.length,
    kwh: round(kwh, 4),
    rate: config.RATE_PER_KWH,
    cost: round(kwh * config.RATE_PER_KWH, 2),
    co2_kg: round(kwh * config.CO2_KG_PER_KWH, 3),
  });
});

// ---------------------------------------------------------------------------
// Billing cycle (calendar month, Philippine time), forecast and bills
// ---------------------------------------------------------------------------
function currentCycle(now = new Date()) {
  const local = new Date(now.getTime() + TZ_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  return {
    start: new Date(Date.UTC(y, m, 1) - TZ_OFFSET_MS),
    days: new Date(Date.UTC(y, m + 1, 0)).getUTCDate(),
  };
}

const firstReadingSince = db.prepare(
  'SELECT MIN(recorded_at) AS t FROM readings WHERE room_id = ? AND recorded_at >= ?'
);

// kWh so far this cycle for one room, plus its forecast for the end of the cycle
function roomCycle(roomId, now = new Date()) {
  return cached(`cycle:${roomId}`, 20 * 1000, () => {
    const cycle = currentCycle(now);
    const rows = selectForUsage.all(roomId, toDbTime(cycle.start), toDbTime(now));
    const kwhSoFar = kwhFromReadings(rows, { maxGapSeconds: config.MAX_GAP_SECONDS });

    // If there's only a week of data, count a week, not the whole month so far
    const first = firstReadingSince.get(roomId, toDbTime(cycle.start)).t;
    const dataStart = first ? parseTime(first) : now;
    const daysElapsed = (now - Math.max(cycle.start, dataStart)) / DAY_MS;

    const f = forecastBill({ kwhSoFar, daysElapsed, cycleDays: cycle.days, rate: config.RATE_PER_KWH });
    return { cycle, kwhSoFar, daysElapsed, ...f };
  });
}

const selectBudget = db.prepare('SELECT monthly_php FROM budgets WHERE room_id = ?');
function roomBudget(roomId) {
  const c = roomCycle(roomId);
  const row = selectBudget.get(roomId);
  const spent = round(c.kwhSoFar * config.RATE_PER_KWH, 2);
  const budget = row ? row.monthly_php : null;
  return { budget, spent, forecast: c.forecastBill, ...budgetStatus({ budget, spent, forecast: c.forecastBill }) };
}

// ---- Forecast: GET /api/forecast?room=A ----
app.get('/api/forecast', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;

  const c = roomCycle(found.id);
  res.json({
    room: found.code,
    cycle_start: toDbTime(c.cycle.start),
    cycle_days: c.cycle.days,
    days_elapsed: round(c.daysElapsed, 2),
    kwh_so_far: round(c.kwhSoFar, 4),
    bill_so_far: round(c.kwhSoFar * config.RATE_PER_KWH, 2),
    forecast_kwh: round(c.forecastKwh, 2),
    forecast_bill: c.forecastBill,
    rate: config.RATE_PER_KWH,
  });
});

// ---- Bills (landlord): GET /api/bills  (optional ?total=2500 = the real bill from the power company) ----
// Without total, the bill is just kWh x rate. Each room pays its share of kWh.
app.get('/api/bills', requireLandlord, (req, res) => {
  const now = new Date();
  const rooms = db.prepare('SELECT id, code, name, is_simulated FROM rooms ORDER BY code').all();
  const data = rooms.map((r) => ({ r, c: roomCycle(r.id, now), b: roomBudget(r.id) }));
  const cycle = currentCycle(now);

  const totalKwh = data.reduce((sum, d) => sum + d.c.kwhSoFar, 0);
  let total = totalKwh * config.RATE_PER_KWH;
  if (req.query.total !== undefined && req.query.total !== '') {
    total = Number(req.query.total);
    if (!Number.isFinite(total) || total < 0) {
      return res.status(400).json({ error: 'total must be a number, 0 or more' });
    }
  }
  total = round(total, 2);

  const amounts = splitBill(total, Object.fromEntries(data.map((d) => [d.r.code, d.c.kwhSoFar])));
  res.json({
    cycle_start: toDbTime(cycle.start),
    cycle_days: cycle.days,
    rate: config.RATE_PER_KWH,
    total_kwh: round(totalKwh, 4),
    total_amount: total,
    total_is_actual: req.query.total !== undefined && req.query.total !== '',
    forecast_bill: round(data.reduce((sum, d) => sum + d.c.forecastBill, 0), 2),
    rooms: data.map(({ r, c, b }) => ({
      room: r.code,
      name: r.name,
      is_simulated: !!r.is_simulated,
      kwh: round(c.kwhSoFar, 4),
      share_pct: totalKwh > 0 ? round((c.kwhSoFar / totalKwh) * 100, 1) : 0,
      amount: amounts[r.code],
      forecast_kwh: round(c.forecastKwh, 2),
      forecast_bill: c.forecastBill,
      budget: b.budget,
      budget_status: b.status,
    })),
  });
});

// ---------------------------------------------------------------------------
// Budget: GET /api/budget?room=A    POST /api/budget {"room":"A","amount":1500}  (amount null = remove)
// ---------------------------------------------------------------------------
app.get('/api/budget', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;
  res.json({ room: found.code, ...roomBudget(found.id) });
});

app.post('/api/budget', (req, res) => {
  const { room, amount } = req.body || {};
  const found = roomFor(req, res, room);
  if (!found) return;
  if (amount === null) {
    db.prepare('DELETE FROM budgets WHERE room_id = ?').run(found.id);
  } else if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0 && amount <= 10_000_000) {
    db.prepare(
      `INSERT INTO budgets (room_id, monthly_php, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(room_id) DO UPDATE SET monthly_php = excluded.monthly_php, updated_at = excluded.updated_at`
    ).run(found.id, round(amount, 2));
  } else {
    return res.status(400).json({ error: 'amount must be a number above 0, or null to remove the budget' });
  }
  res.json({ room: found.code, ...roomBudget(found.id) });
});

// ---------------------------------------------------------------------------
// Away mode: POST /api/away  { "room": "A", "away": true }
// ---------------------------------------------------------------------------
const upsertAway = db.prepare(
  `INSERT INTO room_state (room_id, away, updated_at) VALUES (?, ?, datetime('now'))
   ON CONFLICT(room_id) DO UPDATE SET away = excluded.away, updated_at = excluded.updated_at`
);

app.post('/api/away', (req, res) => {
  const { room, away } = req.body || {};
  if (typeof away !== 'boolean') return res.status(400).json({ error: 'away must be true or false' });
  const found = roomFor(req, res, room);
  if (!found) return;
  upsertAway.run(found.id, away ? 1 : 0);
  res.json({ room: found.code, away });
});

// ---------------------------------------------------------------------------
// Alerts: GET /api/alerts
//  - left_on: the room is on away mode and has been using more than its usual always-on
//    load for the last 10 readings in a row. The always-on load is the 10th percentile of
//    the room's watts over the last 7 days.
//  - budget_warning / budget_over: from the room's monthly budget
// ---------------------------------------------------------------------------
const ALERT_WINDOW = 10; // readings in a row
const ALERT_EXTRA_WATTS = 40; // above the always-on load
const ALERT_MAX_AGE_MS = 15 * 60 * 1000; // ignore rooms that stopped reporting

function baselineWatts(roomId) {
  return cached(`baseline:${roomId}`, 60 * 1000, () => {
    const since = toDbTime(new Date(Date.now() - 7 * DAY_MS));
    const watts = db
      .prepare('SELECT watts FROM readings WHERE room_id = ? AND recorded_at >= ? ORDER BY watts')
      .all(roomId, since)
      .map((r) => r.watts);
    return watts.length ? watts[Math.floor(watts.length * 0.1)] : null;
  });
}

const selectRecent = db.prepare(
  'SELECT watts, away, appliances, recorded_at FROM readings WHERE room_id = ? ORDER BY id DESC LIMIT ?'
);
const peso = (n) => '₱' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

app.get('/api/alerts', (req, res) => {
  const alerts = [];
  const rooms = db
    .prepare(
      `SELECT r.id, r.code, COALESCE(s.away, 0) AS away_switch
       FROM rooms r LEFT JOIN room_state s ON s.room_id = r.id ORDER BY r.code`
    )
    .all()
    .filter((r) => req.user.role === 'landlord' || r.code === req.user.room_code);

  for (const r of rooms) {
    // left on while away
    const recent = selectRecent.all(r.id, ALERT_WINDOW);
    if (recent.length === ALERT_WINDOW && Date.now() - parseTime(recent[0].recorded_at) <= ALERT_MAX_AGE_MS) {
      const newest = recent[0];
      const away = !!r.away_switch || !!newest.away;
      const base = baselineWatts(r.id);
      const minWatts = Math.min(...recent.map((x) => x.watts));
      if (away && base !== null && minWatts > base + ALERT_EXTRA_WATTS) {
        const on = JSON.parse(newest.appliances);
        alerts.push({
          room: r.code,
          kind: 'left_on',
          message:
            `Room ${r.code} is on away mode but still using ${Math.round(newest.watts)} W ` +
            `(usually about ${Math.round(base)} W).` +
            (on.length ? ` Something may be left on: ${on.join(', ')}.` : ''),
          watts: newest.watts,
          baseline_watts: base,
          on,
          recorded_at: newest.recorded_at,
        });
      }
    }

    // budget
    const b = roomBudget(r.id);
    if (b.status === 'over') {
      alerts.push({
        room: r.code, kind: 'budget_over',
        message: `Room ${r.code} has spent ${peso(b.spent)}, which is over the ${peso(b.budget)} budget for this month.`,
      });
    } else if (b.status === 'warning') {
      alerts.push({
        room: r.code, kind: 'budget_warning',
        message: `Room ${r.code} has used ${b.pct_spent}% of its ${peso(b.budget)} budget` +
          (b.forecast > b.budget ? ` and is on track for ${peso(b.forecast)} by the end of the month.` : '.'),
      });
    }
  }
  res.json(alerts);
});

// ---------------------------------------------------------------------------
// Series for charts: GET /api/series?room=A&hours=24&bucket=15
// Average watts in buckets of `bucket` minutes, ending at the room's newest reading.
// ---------------------------------------------------------------------------
app.get('/api/series', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;

  const hours = Math.min(Math.max(Number(req.query.hours) || 24, 1), 24 * 14);
  const bucket = Math.min(Math.max(Number(req.query.bucket) || 15, 1), 24 * 60);

  const last = db.prepare('SELECT MAX(recorded_at) AS t FROM readings WHERE room_id = ?').get(found.id).t;
  if (!last) return res.json({ room: found.code, bucket_minutes: bucket, points: [] });
  const to = parseTime(last);
  const from = new Date(to.getTime() - hours * 60 * 60 * 1000);

  const rows = db
    .prepare(
      `SELECT MIN(recorded_at) AS t, AVG(watts) AS watts FROM readings
       WHERE room_id = ? AND recorded_at >= ? AND recorded_at <= ?
       GROUP BY CAST(strftime('%s', recorded_at) AS INTEGER) / CAST(? AS INTEGER)
       ORDER BY t`
    )
    .all(found.id, toDbTime(from), toDbTime(to), bucket * 60);

  res.json({
    room: found.code,
    bucket_minutes: bucket,
    points: rows.map((r) => ({ t: r.t, watts: round(r.watts, 1) })),
  });
});

// ---------------------------------------------------------------------------
// Daily kWh: GET /api/daily?room=A&days=7  (days are Philippine days, today last)
// ---------------------------------------------------------------------------
app.get('/api/daily', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 31);

  const local = new Date(Date.now() + TZ_OFFSET_MS);
  const todayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - TZ_OFFSET_MS;
  const firstStart = todayStart - (days - 1) * DAY_MS;

  const rows = selectForUsage.all(found.id, toDbTime(new Date(firstStart)), toDbTime(new Date()));
  const out = [];
  for (let i = 0; i < days; i++) {
    const start = firstStart + i * DAY_MS;
    const slice = rows.filter((r) => {
      const t = parseTime(r.recorded_at).getTime();
      return t >= start && t < start + DAY_MS;
    });
    const kwh = kwhFromReadings(slice, { maxGapSeconds: config.MAX_GAP_SECONDS });
    out.push({
      date: new Date(start + TZ_OFFSET_MS).toISOString().slice(0, 10),
      kwh: round(kwh, 3),
      cost: round(kwh * config.RATE_PER_KWH, 2),
    });
  }
  res.json({ room: found.code, days: out });
});

// ---------------------------------------------------------------------------
// Appliance detection: GET /api/appliances?room=A&hours=24
// Finds the appliances that switched on and off, from the room's total watts.
// It is an estimate. Names the tenant taught (labels) are tried first.
// ---------------------------------------------------------------------------
const selectLabels = db.prepare('SELECT id, name, watts FROM appliance_labels WHERE room_id = ? ORDER BY id');

app.get('/api/appliances', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;
  const hours = Math.min(Math.max(Number(req.query.hours) || 24, 1), 24 * 7);

  const last = db.prepare('SELECT MAX(recorded_at) AS t FROM readings WHERE room_id = ?').get(found.id).t;
  if (!last) return res.json({ room: found.code, hours, to: null, events: [], on_now: [] });
  const to = parseTime(last);
  const from = new Date(to.getTime() - hours * 60 * 60 * 1000);

  const rows = selectForUsage.all(found.id, toDbTime(from), toDbTime(to));
  const { events, on_now } = detectAppliances(rows, selectLabels.all(found.id));
  res.json({ room: found.code, hours, to: toDbTime(to), events: events.reverse(), on_now });
});

// ---- Names the tenant taught the system ----
app.get('/api/labels', (req, res) => {
  const found = roomFor(req, res, req.query.room);
  if (!found) return;
  res.json(selectLabels.all(found.id));
});

app.post('/api/labels', (req, res) => {
  const { room, name, watts } = req.body || {};
  const found = roomFor(req, res, room);
  if (!found) return;
  const clean = typeof name === 'string' ? name.trim() : '';
  if (clean.length < 1 || clean.length > 40) return res.status(400).json({ error: 'name must be 1 to 40 characters' });
  if (typeof watts !== 'number' || !Number.isFinite(watts) || watts <= 0 || watts > 10000) {
    return res.status(400).json({ error: 'watts must be a number between 1 and 10000' });
  }
  if (selectLabels.all(found.id).length >= 30) return res.status(400).json({ error: 'a room can have up to 30 taught appliances' });
  const info = db.prepare('INSERT INTO appliance_labels (room_id, name, watts) VALUES (?, ?, ?)').run(found.id, clean, Math.round(watts));
  res.status(201).json({ id: Number(info.lastInsertRowid), name: clean, watts: Math.round(watts) });
});

app.delete('/api/labels/:id', (req, res) => {
  const label = db
    .prepare('SELECT l.id, r.code FROM appliance_labels l JOIN rooms r ON r.id = l.room_id WHERE l.id = ?')
    .get(Number(req.params.id));
  if (!label) return res.status(404).json({ error: 'no such label' });
  if (!roomFor(req, res, label.code)) return;
  db.prepare('DELETE FROM appliance_labels WHERE id = ?').run(label.id);
  res.json({ ok: true });
});

// Unknown /api paths get JSON, not an HTML page
app.use('/api', (req, res) => res.status(404).json({ error: 'no such endpoint' }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Energy Monitor API running on http://localhost:${PORT}`);
  console.log(`The ESP32 can reach it at http://<your-laptop-ip>:${PORT} on the same WiFi`);
  if (config.DEVICE_KEY === 'change-me-device-key') {
    console.log('Note: still using the default device key. Set DEVICE_KEY before a real demo.');
  }
  if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) {
    console.log('No accounts yet, so nobody can log in. Run: npm run users -- demo');
  }
});
