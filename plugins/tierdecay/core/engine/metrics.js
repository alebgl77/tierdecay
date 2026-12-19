'use strict';

const { evidence, exceedsPolicy } = require('./calibrate');
const { ensureFinite, metricLoss, ValidationError, classifyOutcome } = require('./statistics');

// These values describe a ledger snapshot. Every one can decrease after
// an epoch change or a ledger correction, so every exported series is a gauge.
const FIELDS = [
  ['observations', 'observations', 'Measured task rows in the selected epoch.'],
  ['accepted', 'accepted_tasks', 'Rows with an explicit pass outcome.'],
  ['rejected', 'rejected_tasks', 'Rows with an explicit fail outcome.'],
  ['unknown', 'unknown_outcomes', 'Rows without an explicit pass or fail outcome.'],
  ['failures', 'failed_attempts', 'Sum of failed attempts, including retries.'],
  ['escalations', 'escalations', 'Sum of recorded escalations.'],
  ['incidents', 'incident_rows', 'Rows with positive recorded incident loss.'],
  ['overCap', 'over_cap_rows', 'Rows exceeding one or more configured bounds.'],
  ['resourceCost', 'resource_cost', 'Recorded resource cost in configured units.'],
  ['incidentLoss', 'incident_loss', 'Recorded incident loss in configured units.'],
  ['fullyLoadedLoss', 'fully_loaded_loss', 'Resource and incident costs plus configured risk, failure and escalation penalties.'],
  ['acceptanceRate', 'acceptance_ratio', 'Fraction of tasks accepted when all outcomes are classified.'],
  ['costPerAccepted', 'cost_per_accepted_task', 'All recorded resource costs divided by accepted tasks when all outcomes are classified.'],
  ['lossPerAccepted', 'loss_per_accepted_task', 'Fully loaded loss divided by accepted tasks when all outcomes are classified.']
];

function increment(old, amount) {
  const next = old + amount;
  if (!Number.isSafeInteger(next)) throw new ValidationError('metric count exceeds safe integer range');
  return next;
}

function aggregate(rows, policy) {
  const totals = {
    observations: rows.length, accepted: 0, rejected: 0, unknown: 0,
    failures: 0, escalations: 0, incidents: 0, overCap: 0,
    resourceCost: 0, incidentLoss: 0, fullyLoadedLoss: 0
  };
  for (const row of rows) {
    totals[classifyOutcome(row.outcome)]++;
    totals.failures = increment(totals.failures, row.failures);
    totals.escalations = increment(totals.escalations, row.escalations);
    if (row.incidentLoss > 0) totals.incidents++;
    if (exceedsPolicy(row, policy)) totals.overCap++;
    totals.resourceCost = ensureFinite(totals.resourceCost + row.resourceCost, 'resource cost');
    totals.incidentLoss = ensureFinite(totals.incidentLoss + row.incidentLoss, 'incident loss');
    totals.fullyLoadedLoss = ensureFinite(totals.fullyLoadedLoss + metricLoss(row, row.risk, policy), 'fully loaded loss');
  }
  const complete = totals.unknown === 0;
  totals.acceptanceRate = complete && rows.length ? totals.accepted / rows.length : null;
  totals.costPerAccepted = complete && totals.accepted ? totals.resourceCost / totals.accepted : null;
  totals.lossPerAccepted = complete && totals.accepted ? totals.fullyLoadedLoss / totals.accepted : null;
  return totals;
}

function prometheus({ groups, skipped }) {
  const lines = [
    '# HELP tierdecay_excluded_rows Rows excluded from this snapshot.',
    '# TYPE tierdecay_excluded_rows gauge',
    'tierdecay_excluded_rows{reason="legacy"} ' + skipped.legacy,
    'tierdecay_excluded_rows{reason="other_epoch"} ' + skipped.otherEpoch
  ];
  for (const [field, suffix, help] of FIELDS) {
    const name = 'tierdecay_' + suffix;
    lines.push('# HELP ' + name + ' ' + help, '# TYPE ' + name + ' gauge');
    for (const group of groups) {
      if (group[field] === null) continue;
      const labels = '{tier="' + group.tier + '",risk="' + group.risk + '"}';
      lines.push(name + labels + ' ' + group[field]);
    }
  }
  return lines.join('\n') + '\n';
}

function metrics({ ledger, config, format = 'prometheus' }) {
  if (format !== 'prometheus' && format !== 'json') {
    throw new ValidationError('metrics format must be prometheus or json');
  }
  const { active, policy, skipped } = evidence(ledger, config);
  const groups = [];
  // Keep the label space closed. Never render user-controlled names,
  // outcomes, repository paths, units, model bindings or observation IDs.
  for (const tier of ['T1', 'T2', 'T3']) {
    for (const risk of [0, 1, 2, 3]) {
      const rows = active.filter(row => row.executed === tier && row.risk === risk);
      groups.push({ tier, risk, ...aggregate(rows, policy) });
    }
  }
  const snapshot = { schemaVersion: 1, skipped, totals: aggregate(active, policy), groups };
  return format === 'json' ? snapshot : prometheus(snapshot);
}

module.exports = { metrics };
