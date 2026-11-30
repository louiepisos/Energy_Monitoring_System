// OWNER: Logic person.  Pure functions only (no database, no Express),
// so they can be tested with the sample data in web/sample-readings.json.
//
// NOTE: Louie wrote kwhFromReadings so GET /api/usage could run right away.
// Logic person: read it through and improve it if you spot anything wrong.

const DEFAULT_MAX_GAP_SECONDS = 300;

// "YYYY-MM-DD HH:MM:SS" (UTC) -> milliseconds
function toMs(recordedAt) {
  const s = String(recordedAt).replace(' ', 'T');
  return Date.parse(/Z$|[+-]\d{2}:\d{2}$/.test(s) ? s : s + 'Z');
}

/**
 * Turns a list of readings into kWh.
 *
 * For every pair of consecutive readings it takes the average watts, multiplies by the
 * time between them, and adds everything up.  kWh = watts x hours / 1000
 *
 * If the gap between two readings is bigger than maxGapSeconds, we assume the node was
 * offline and skip that gap, so the total doesn't get inflated.
 *
 * @param {Array<{watts:number, recorded_at:string}>} readings  recorded_at in UTC
 * @param {{maxGapSeconds?:number}} [options]
 * @returns {number} kWh
 */
function kwhFromReadings(readings, { maxGapSeconds = DEFAULT_MAX_GAP_SECONDS } = {}) {
  const sorted = [...readings].sort((a, b) => toMs(a.recorded_at) - toMs(b.recorded_at));
  let kwh = 0;

  for (let i = 1; i < sorted.length; i++) {
    const seconds = (toMs(sorted[i].recorded_at) - toMs(sorted[i - 1].recorded_at)) / 1000;
    if (seconds <= 0 || seconds > maxGapSeconds) continue;

    const avgWatts = (sorted[i].watts + sorted[i - 1].watts) / 2;
    kwh += (avgWatts * (seconds / 3600)) / 1000;
  }

  return kwh;
}

/**
 * Splits one electric bill between rooms in proportion to each room's kWh.
 *
 * Shared loads (hallway light, water pump, etc.) are not metered, so they are
 * spread across the rooms in the same proportion as their own usage. Whoever
 * uses more pays more of the shared part too. If nobody used any power, the bill
 * is split equally.
 *
 * Amounts are rounded to centavos, and the leftover centavos go to the rooms with
 * the biggest remainders, so the amounts always add up to totalAmount exactly.
 *
 * @param {number} totalAmount  total bill in PHP
 * @param {Object<string, number>} kwhByRoom  e.g. { A: 42.1, B: 30.5, C: 51.0 }
 * @returns {Object<string, number>}  PHP per room, e.g. { A: 410.2, B: 297.2, C: 497.1 }
 */
function splitBill(totalAmount, kwhByRoom) {
  if (!Number.isFinite(totalAmount) || totalAmount < 0) {
    throw new Error('totalAmount must be a number, 0 or more');
  }
  const codes = Object.keys(kwhByRoom);
  if (codes.length === 0) return {};
  for (const c of codes) {
    if (!Number.isFinite(kwhByRoom[c]) || kwhByRoom[c] < 0) {
      throw new Error(`kWh for room ${c} must be a number, 0 or more`);
    }
  }

  const totalKwh = codes.reduce((sum, c) => sum + kwhByRoom[c], 0);
  const totalCents = Math.round(totalAmount * 100);

  const shares = codes.map((c) => {
    const exact = totalKwh > 0 ? (totalCents * kwhByRoom[c]) / totalKwh : totalCents / codes.length;
    return { code: c, cents: Math.floor(exact + 1e-9), remainder: exact - Math.floor(exact + 1e-9) };
  });

  let left = totalCents - shares.reduce((sum, s) => sum + s.cents, 0);
  [...shares].sort((a, b) => b.remainder - a.remainder).forEach((s) => {
    if (left > 0) { s.cents += 1; left -= 1; }
  });

  return Object.fromEntries(shares.map((s) => [s.code, s.cents / 100]));
}

module.exports = { kwhFromReadings, splitBill };
