// Checks how good the appliance detection is on the seeded (fake) data, because the seed
// script knows which appliances were really on.
//   npm run seed        (first, to have data)
//   npm run eval
const db = require('../src/db');
const { detectAppliances } = require('../src/logic/appliances');

const toMs = (s) => Date.parse(s.replace(' ', 'T') + 'Z');
const TOLERANCE_MIN = 3;

for (const room of db.prepare('SELECT id, code FROM rooms ORDER BY code').all()) {
  const rows = db
    .prepare('SELECT watts, appliances, recorded_at FROM readings WHERE room_id = ? ORDER BY recorded_at, id')
    .all(room.id);
  if (rows.length < 100) continue;

  // What was really on: one interval per appliance that switched on
  const truth = [];
  const open = new Map();
  rows.forEach((r, i) => {
    const on = new Set(JSON.parse(r.appliances));
    for (const name of on) if (!open.has(name)) open.set(name, toMs(r.recorded_at));
    for (const [name, start] of [...open]) {
      if (!on.has(name)) { truth.push({ name, start, end: toMs(r.recorded_at) }); open.delete(name); }
    }
  });
  for (const [name, start] of open) truth.push({ name, start, end: null });

  const { events } = detectAppliances(rows);
  const first = toMs(rows[0].recorded_at);
  const usable = truth.filter((t) => t.start > first + 5 * 60000); // skip ones already on at the start

  let found = 0;
  let named = 0;
  for (const t of usable) {
    const hit = events.find((e) => Math.abs(toMs(e.start) - t.start) <= TOLERANCE_MIN * 60000);
    if (hit) {
      found++;
      if (hit.guess === t.name) named++;
    }
  }
  const real = events.filter((e) => truth.some((t) => Math.abs(toMs(e.start) - t.start) <= TOLERANCE_MIN * 60000));

  console.log(
    `Room ${room.code}: ${usable.length} real switch-ons, ${events.length} detected.\n` +
      `  found the switch-on time: ${found}/${usable.length}  (${Math.round((100 * found) / Math.max(usable.length, 1))}%)\n` +
      `  and named it correctly:   ${named}/${usable.length}  (${Math.round((100 * named) / Math.max(usable.length, 1))}%)\n` +
      `  detected events that matched a real one: ${real.length}/${events.length}`
  );
}
