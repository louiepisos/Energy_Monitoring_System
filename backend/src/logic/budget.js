// Budget status for one room. Pure function.

/**
 * @param {{budget:number|null, spent:number, forecast:number}} input  all in PHP
 * @returns {{status:'none'|'ok'|'warning'|'over', pct_spent:number|null, remaining:number|null}}
 *   over    = already spent the whole budget
 *   warning = spent 80% or more, or on track to go over by the end of the month
 */
function budgetStatus({ budget, spent, forecast }) {
  if (budget === null || budget === undefined || !(budget > 0)) {
    return { status: 'none', pct_spent: null, remaining: null };
  }
  const pct = Math.round((spent / budget) * 1000) / 10;
  const remaining = Math.round((budget - spent) * 100) / 100;
  let status = 'ok';
  if (spent >= budget) status = 'over';
  else if (spent >= 0.8 * budget || forecast > budget) status = 'warning';
  return { status, pct_spent: pct, remaining };
}

module.exports = { budgetStatus };
