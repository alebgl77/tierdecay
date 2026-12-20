'use strict';

// All four bounds are estimates of measurement ranges. Risk tolerances,
// confidence, penalties and the cost unit must come from the operator.
const { validateConfig, validateMeasurements, ValidationError, metricLoss, tierStatistics, qualifies } = require('./statistics');
const { isIsoDate } = require('./markdown');

const BOUNDS = [
  ['costCap', 'resourceCost'],
  ['incidentCap', 'incidentLoss'],
  ['maximumFailures', 'failures'],
  ['maximumEscalations', 'escalations']
];

function exceedsPolicy(row, policy) {
  return BOUNDS.some(([cap, field]) => row[field] > policy[cap]);
}

// Both diagnostics must be able to explain why an active policy rejects a
// measurement. Reuse the router's structural checks before comparing bounds.
function evidence(ledger, config) {
  const input = validateConfig(config);
  // Disabled router templates normally skip validation. Diagnostics require
  // complete numeric settings, even when the policy is still under review.
  const policy = validateConfig({ ...input, enabled: true, calibrated: true });
  if (!ledger || !Array.isArray(ledger.observations) || !Array.isArray(ledger.legacy)) {
    throw new ValidationError('a parsed ledger is required');
  }
  const rows = ledger.observations;
  validateMeasurements(rows, { ...policy, bindingEpoch: null });
  for (const row of rows) {
    if (typeof row.obsId !== 'string' || typeof row.class !== 'string' || !isIsoDate(row.date)) {
      throw new ValidationError('invalid observation identity or date');
    }
  }
  const active = rows.filter(row => row.epoch === policy.bindingEpoch)
    .sort((a, b) => a.obsId < b.obsId ? -1 : a.obsId > b.obsId ? 1 : 0);
  return {
    policy, active,
    skipped: { legacy: ledger.legacy.length, otherEpoch: rows.length - active.length }
  };
}

function calibrate({ ledger, config }) {
  const { active, policy, skipped } = evidence(ledger, config);
  const observed = {};
  const changes = [];
  const candidate = { ...policy, failureThresholds: [...policy.failureThresholds], riskExposure: [...policy.riskExposure] };
  for (const [cap, field] of BOUNDS) {
    const peak = active.reduce((highest, row) => Math.max(highest, row[field]), 0);
    observed[cap] = active.length ? peak : null;
    if (peak > policy[cap]) {
      candidate[cap] = peak;
      changes.push({ field: cap, from: policy[cap], to: peak });
    }
  }
  validateConfig(candidate);
  validateMeasurements(active, candidate);

  // A proposal covers the measurements. Only the exact cell can earn a
  // route. A large aggregate count must never imply a safe lower tier.
  const cells = new Map();
  for (const row of active) {
    metricLoss(row, row.risk, candidate);
    const key = JSON.stringify([row.class, row.risk, row.executed]);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(row);
  }
  let unknown = 0;
  let blocked = 0;
  let sampled = 0;
  let withinFailureBound = 0;
  for (const rows of cells.values()) {
    // Dropping unresolved rows alone could bias a group towards success.
    const { risk, executed } = rows[0];
    const stats = tierStatistics(rows, executed, candidate);
    if (stats.unknown) {
      unknown += stats.unknown;
      blocked++;
      continue;
    }
    if (stats.n < candidate.minSamples) continue;
    sampled++;
    if (qualifies(stats, risk, candidate)) withinFailureBound++;
  }
  return {
    schemaVersion: 1,
    status: sampled ? 'review' : 'collect',
    observations: active.length, unknown, skipped, observed, changes,
    cells: { measured: cells.size, blocked, sampled, withinFailureBound },
    proposal: sampled ? { ...candidate, enabled: false, calibrated: false } : null
  };
}

module.exports = { calibrate, evidence, exceedsPolicy };
