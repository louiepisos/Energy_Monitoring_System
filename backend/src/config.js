// Settings the backend uses. They live in code for now,
// and we can move them into the database later if we need to.

module.exports = {
  // PHP per kWh. Change it to the rate on your real bill.
  RATE_PER_KWH: Number(process.env.RATE_PER_KWH) || 12,

  // kg CO2 per kWh. Just a placeholder, look up the latest figure.
  CO2_KG_PER_KWH: Number(process.env.CO2_KG_PER_KWH) || 0.7,

  // If the gap between two readings is longer than this (in seconds),
  // we treat the node as offline and don't count that gap.
  MAX_GAP_SECONDS: 300,

  // The ESP32 and the simulator send this in the "x-device-key" header when they post
  // readings. Change it (set the DEVICE_KEY environment variable) before a real demo,
  // and put the same value in the firmware.
  DEVICE_KEY: process.env.DEVICE_KEY || 'change-me-device-key',

  // Signs the login cookies. If you don't set it, a new random one is made every time
  // the server starts, which just means everyone has to log in again after a restart.
  SESSION_SECRET: process.env.SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
  SESSION_HOURS: 8,
};
