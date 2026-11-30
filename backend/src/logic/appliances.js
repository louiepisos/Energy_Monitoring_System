// Appliance detection from one room's total watts (NILM: non-intrusive load monitoring).
// Pure functions only (no database, no Express), so they are easy to test.
//
// The idea: the clamp only sees the TOTAL power of the room. When an appliance switches on,
// the total jumps up by about that appliance's watts, and when it switches off it drops by
// the same amount. So we:
//   1. find the jumps (step changes),
//   2. pair each jump up with a matching jump down (that gives us start, end and watts),
//   3. compare the watts and the duration with a table of typical appliances.
//
// This is an ESTIMATE. It cannot tell apart appliances with similar watts, and two
// appliances that switch on in the same minute look like one bigger appliance.

const DEFAULT_PROFILES = [
  // watts: typical value and range (PH household appliances), minutes: typical time on
  { name: 'Fridge compressor', watts: 110, min: 60, max: 200, minutes: [4, 60] },
  { name: 'Light', watts: 20, min: 8, max: 45, minutes: [10, 900] },
  { name: 'Fan', watts: 55, min: 30, max: 95, minutes: [20, 900] },
  { name: 'Laptop / charger', watts: 60, min: 35, max: 110, minutes: [20, 600] },
  { name: 'TV', watts: 110, min: 70, max: 200, minutes: [15, 480] },
  { name: 'Rice cooker', watts: 650, min: 400, max: 950, minutes: [10, 90] },
  { name: 'Aircon', watts: 900, min: 600, max: 1500, minutes: [45, 720] },
  { name: 'Microwave', watts: 1000, min: 700, max: 1500, minutes: [1, 20] },
  { name: 'Iron', watts: 1000, min: 700, max: 1300, minutes: [5, 90] },
  { name: 'Kettle', watts: 1500, min: 1100, max: 2200, minutes: [2, 10] },
  { name: 'Hair dryer', watts: 1500, min: 900, max: 2000, minutes: [2, 25] },
  { name: 'Water heater', watts: 3000, min: 2200, max: 4500, minutes: [3, 40] },
];

const DEFAULTS = {
  minStepWatts: 20, // ignore jumps smaller than this (noise, a phone charger...)
  window: 2, // readings used on each side of a jump
  maxGapSeconds: 300, // a bigger gap means the node was offline: don't look across it
  pairTolerance: 0.3, // an "off" drop must be within 30% (or 25 W) of the "on" jump
  minConfidence: 0.25, // below this we say "Unknown appliance"
};

const toMs = (recordedAt) => {
  const s = String(recordedAt).replace(' ', 'T');
  return Date.parse(/Z$|[+-]\d{2}:\d{2}$/.test(s) ? s : s + 'Z');
};
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fmt = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

/**
 * Finds the jumps in the total power.
 * @param {Array<{watts:number, recorded_at:string}>} readings
 * @returns {Array<{t:number, delta:number}>}  t = ms of the first reading after the jump
 */
function findSteps(readings, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const rows = readings
    .map((r) => ({ t: toMs(r.recorded_at), w: r.watts }))
    .sort((a, b) => a.t - b.t);
  const W = o.window;
  const deltas = new Array(rows.length).fill(0);

  for (let i = W; i <= rows.length - W; i++) {
    const before = rows.slice(i - W, i);
    const after = rows.slice(i, i + W);
    const span = [...before, ...after];
    let broken = false; // don't compare across a gap in the data
    for (let k = 1; k < span.length; k++) {
      if ((span[k].t - span[k - 1].t) / 1000 > o.maxGapSeconds) broken = true;
    }
    if (broken) continue;
    deltas[i] = median(after.map((r) => r.w)) - median(before.map((r) => r.w));
  }

  // Keep only the strongest point of each jump, so one switch = one step
  const steps = [];
  for (let i = 0; i < rows.length; i++) {
    const d = deltas[i];
    if (Math.abs(d) < o.minStepWatts) continue;
    let isPeak = true;
    for (let k = Math.max(0, i - W); k <= Math.min(rows.length - 1, i + W); k++) {
      if (k !== i && Math.abs(deltas[k]) > Math.abs(d)) isPeak = false;
      if (k < i && Math.abs(deltas[k]) === Math.abs(d)) isPeak = false; // tie: keep the first
    }
    if (isPeak) steps.push({ t: rows[i].t, delta: d });
  }
  return steps;
}

/**
 * Scores how well an event looks like each known appliance. Returns the best guesses.
 * customLabels = what the tenant taught us, e.g. [{ name: 'My aircon', watts: 870 }]
 */
function matchAppliance(watts, minutes, customLabels = [], options = {}, stillOn = false) {
  const o = { ...DEFAULTS, ...options };
  const candidates = [];

  for (const p of DEFAULT_PROFILES) {
    const sigma = Math.max((p.max - p.min) / 4, 5);
    let score = Math.exp(-0.5 * ((watts - p.watts) / sigma) ** 2);
    if (watts < p.min * 0.8 || watts > p.max * 1.2) score *= 0.05; // clearly outside its range
    // Duration check. If it is still on, we only know it has run AT LEAST this long.
    if (minutes !== null) {
      const tooShort = !stillOn && minutes < p.minutes[0] * 0.5;
      const tooLong = minutes > p.minutes[1] * 1.5;
      if (tooShort || tooLong) score *= 0.3;
    }
    candidates.push({ name: p.name, score, taught: false });
  }
  for (const l of customLabels) {
    const sigma = Math.max(l.watts * 0.1, 5);
    const score = 3 * Math.exp(-0.5 * ((watts - l.watts) / sigma) ** 2); // taught names win ties
    candidates.push({ name: l.name, score, taught: true });
  }

  const total = candidates.reduce((s, c) => s + c.score, 0);
  if (total < 1e-9) return { best: 'Unknown appliance', confidence: 0, candidates: [] };

  const ranked = candidates
    .map((c) => ({ name: c.name, confidence: Math.round((c.score / total) * 100) / 100, taught: c.taught }))
    .filter((c) => c.confidence >= 0.05)
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3);

  const best = ranked[0];
  return {
    best: best.confidence >= o.minConfidence ? best.name : 'Unknown appliance',
    confidence: best.confidence,
    candidates: ranked,
  };
}

/**
 * Turns readings into appliance events.
 * @returns {{ events: Array, on_now: Array }}
 *   events: every appliance that switched on in this period (end = null if it is still on)
 *   on_now: the ones that are still on at the last reading
 */
function detectAppliances(readings, customLabels = [], options = {}) {
  const o = { ...DEFAULTS, ...options };
  const steps = findSteps(readings, o);
  const lastT = readings.length ? Math.max(...readings.map((r) => toMs(r.recorded_at))) : null;

  const open = []; // switched on, not yet switched off
  const events = [];

  for (const step of steps) {
    if (step.delta > 0) {
      open.push({ start: step.t, up: step.delta });
      continue;
    }
    // A drop. Find the open "on" that has the closest size.
    const drop = -step.delta;
    let bestI = -1;
    let bestDiff = Infinity;
    open.forEach((e, i) => {
      const diff = Math.abs(e.up - drop);
      const tolerance = Math.max(25, o.pairTolerance * e.up);
      if (diff <= tolerance && diff < bestDiff) { bestDiff = diff; bestI = i; }
    });
    if (bestI === -1) continue; // it was on before our window started
    const e = open.splice(bestI, 1)[0];
    events.push({ start: e.start, end: step.t, watts: (e.up + drop) / 2 });
  }
  for (const e of open) events.push({ start: e.start, end: null, watts: e.up });

  const result = events
    .sort((a, b) => a.start - b.start)
    .map((e) => {
      const minutes = Math.round(((e.end === null ? lastT : e.end) - e.start) / 60000);
      const m = matchAppliance(e.watts, minutes, customLabels, o, e.end === null);
      return {
        start: fmt(e.start),
        end: e.end === null ? null : fmt(e.end),
        minutes,
        watts: Math.round(e.watts),
        guess: m.best,
        confidence: m.confidence,
        candidates: m.candidates,
        still_on: e.end === null,
      };
    });

  return { events: result, on_now: result.filter((e) => e.still_on) };
}

module.exports = { detectAppliances, findSteps, matchAppliance, DEFAULT_PROFILES };
