const test = require('node:test');
const assert = require('node:assert');
const { splitBill } = require('../src/logic/billing');
const { forecastBill } = require('../src/logic/forecast');

const sum = (o) => Math.round(Object.values(o).reduce((a, b) => a + b, 0) * 100) / 100;

test('splitBill: split in proportion to kWh', () => {
  assert.deepStrictEqual(splitBill(1000, { A: 10, B: 30 }), { A: 250, B: 750 });
});

test('splitBill: the amounts add up to the total exactly', () => {
  const out = splitBill(1000, { A: 1, B: 1, C: 1 });
  assert.strictEqual(sum(out), 1000);
  const out2 = splitBill(1234.57, { A: 18.1, B: 17.9, C: 50.3 });
  assert.strictEqual(sum(out2), 1234.57);
});

test('splitBill: nobody used power = equal split', () => {
  assert.deepStrictEqual(splitBill(300, { A: 0, B: 0, C: 0 }), { A: 100, B: 100, C: 100 });
});

test('splitBill: a room with 0 kWh pays 0 when others used power', () => {
  assert.deepStrictEqual(splitBill(500, { A: 0, B: 5 }), { A: 0, B: 500 });
});

test('splitBill: bad input throws', () => {
  assert.throws(() => splitBill(-1, { A: 1 }));
  assert.throws(() => splitBill(100, { A: -1 }));
  assert.deepStrictEqual(splitBill(100, {}), {});
});

test('forecastBill: 10 kWh in 10 days of a 30 day cycle = 30 kWh', () => {
  const f = forecastBill({ kwhSoFar: 10, daysElapsed: 10, cycleDays: 30, rate: 12 });
  assert.strictEqual(f.forecastKwh, 30);
  assert.strictEqual(f.forecastBill, 360);
});

test('forecastBill: a tiny daysElapsed is not blown up', () => {
  const f = forecastBill({ kwhSoFar: 2, daysElapsed: 0.05, cycleDays: 30, rate: 12 });
  assert.strictEqual(f.forecastKwh, 60); // treated as 1 day, not 0.05
});

test('forecastBill: after the cycle ends, forecast = actual', () => {
  const f = forecastBill({ kwhSoFar: 90, daysElapsed: 45, cycleDays: 30, rate: 10 });
  assert.strictEqual(f.forecastKwh, 90);
});

test('forecastBill: bad input throws', () => {
  assert.throws(() => forecastBill({ kwhSoFar: NaN, daysElapsed: 1, cycleDays: 30, rate: 12 }));
  assert.throws(() => forecastBill({ kwhSoFar: 1, daysElapsed: 1, cycleDays: 0, rate: 12 }));
});
