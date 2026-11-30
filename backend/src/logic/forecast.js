// OWNER: Logic person.  Pure function, easy to test.

/**
 * Predicts the bill at the end of the billing cycle from the usage so far.
 * Simple version: (kwhSoFar / daysElapsed) * cycleDays * rate
 *
 * The first day is noisy, so daysElapsed is never counted as less than 1.
 * That way a few hours of data can't blow up into a crazy forecast.
 * It's also capped at cycleDays, because a forecast can't look past the end of the cycle.
 *
 * @param {{kwhSoFar:number, daysElapsed:number, cycleDays:number, rate:number}} input
 * @returns {{forecastKwh:number, forecastBill:number}}
 */
function forecastBill({ kwhSoFar, daysElapsed, cycleDays, rate }) {
  const ok = [kwhSoFar, daysElapsed, cycleDays, rate].every(Number.isFinite);
  if (!ok || kwhSoFar < 0 || cycleDays <= 0 || rate < 0) {
    throw new Error('kwhSoFar, daysElapsed, cycleDays and rate must be valid numbers');
  }
  const days = Math.min(Math.max(daysElapsed, 1), cycleDays);
  const forecastKwh = (kwhSoFar / days) * cycleDays;
  return {
    forecastKwh: Math.round(forecastKwh * 10000) / 10000,
    forecastBill: Math.round(forecastKwh * rate * 100) / 100,
  };
}

module.exports = { forecastBill };
