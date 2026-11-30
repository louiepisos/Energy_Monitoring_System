const test = require('node:test');
const assert = require('node:assert');
const { detectAppliances, matchAppliance } = require('../src/logic/appliances');
const { budgetStatus } = require('../src/logic/budget');

// Builds one reading per minute from a function of the minute number
function series(minutes, fn, startMs = Date.parse('2026-10-20T00:00:00Z')) {
  return Array.from({ length: minutes }, (_, i) => ({
    watts: fn(i),
    recorded_at: new Date(startMs + i * 60000).toISOString().slice(0, 19).replace('T', ' '),
  }));
}

test('finds a rice cooker: +650 W for 30 minutes', () => {
  const r = series(120, (i) => 60 + (i >= 40 && i < 70 ? 650 : 0));
  const { events, on_now } = detectAppliances(r);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].guess, 'Rice cooker');
  assert.ok(Math.abs(events[0].minutes - 30) <= 1);
  assert.ok(Math.abs(events[0].watts - 650) <= 5);
  assert.strictEqual(on_now.length, 0);
});

test('an appliance that is still on shows in on_now', () => {
  const r = series(100, (i) => 70 + (i >= 50 ? 900 : 0));
  const { on_now } = detectAppliances(r);
  assert.strictEqual(on_now.length, 1);
  assert.strictEqual(on_now[0].guess, 'Aircon');
  assert.strictEqual(on_now[0].end, null);
});

test('two overlapping appliances are both found', () => {
  // TV on 20-100, kettle... no: rice cooker on 40-70 while the TV is on
  const r = series(150, (i) => 60 + (i >= 20 && i < 120 ? 110 : 0) + (i >= 50 && i < 80 ? 650 : 0));
  const { events } = detectAppliances(r);
  assert.strictEqual(events.length, 2);
  const names = events.map((e) => e.guess).sort();
  assert.deepStrictEqual(names, ['Rice cooker', 'TV']);
});

test('small noise does not make events', () => {
  const r = series(200, (i) => 80 + Math.sin(i) * 3);
  assert.strictEqual(detectAppliances(r).events.length, 0);
});

test('a gap in the data (node offline) is not read as an appliance', () => {
  const a = series(30, () => 80);
  const b = series(30, () => 900, Date.parse('2026-10-20T03:00:00Z')); // 2.5 h later
  assert.strictEqual(detectAppliances([...a, ...b]).events.length, 0);
});

test('taught labels win: a 870 W load the tenant named "Ate Mia aircon"', () => {
  const m = matchAppliance(870, 120, [{ name: 'Ate Mia aircon', watts: 870 }]);
  assert.strictEqual(m.best, 'Ate Mia aircon');
});

test('something odd is called unknown, not forced into a guess', () => {
  const m = matchAppliance(12000, 60);
  assert.strictEqual(m.best, 'Unknown appliance');
});

test('budgetStatus', () => {
  assert.strictEqual(budgetStatus({ budget: null, spent: 10, forecast: 20 }).status, 'none');
  assert.strictEqual(budgetStatus({ budget: 1000, spent: 300, forecast: 800 }).status, 'ok');
  assert.strictEqual(budgetStatus({ budget: 1000, spent: 300, forecast: 1200 }).status, 'warning');
  assert.strictEqual(budgetStatus({ budget: 1000, spent: 850, forecast: 900 }).status, 'warning');
  assert.strictEqual(budgetStatus({ budget: 1000, spent: 1000, forecast: 1500 }).status, 'over');
  assert.strictEqual(budgetStatus({ budget: 1000, spent: 250, forecast: 500 }).pct_spent, 25);
});

const auth = require('../src/auth');

test('auth: password hashing', () => {
  const h = auth.hashPassword('hunter2hunter2');
  assert.ok(auth.verifyPassword('hunter2hunter2', h));
  assert.ok(!auth.verifyPassword('wrong-password', h));
  assert.ok(!auth.verifyPassword('x', 'garbage'));
  assert.notStrictEqual(h, auth.hashPassword('hunter2hunter2')); // random salt
});

test('auth: tokens can be checked, and tampering or expiry is rejected', () => {
  const t = auth.signToken({ uid: 1 }, 'secret', 1);
  assert.strictEqual(auth.verifyToken(t, 'secret').uid, 1);
  assert.strictEqual(auth.verifyToken(t, 'other-secret'), null);
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ uid: 2, exp: Date.now() + 1e9 })).toString('base64url');
  assert.strictEqual(auth.verifyToken(`${forged}.${sig}`, 'secret'), null);
  assert.strictEqual(auth.verifyToken(auth.signToken({ uid: 1 }, 'secret', -1), 'secret'), null);
  assert.strictEqual(auth.verifyToken('nonsense', 'secret'), null);
});
