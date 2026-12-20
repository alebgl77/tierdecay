'use strict';

// Coverage for a supervised collection phase. The planner never dispatches a
// task, fills in a missing outcome or changes a routing decision.
const fs = require('node:fs');
const path = require('node:path');
const { parseLedger, StateError } = require('./markdown');
const { MEASURED_HEADER, MEASURED_SEPARATOR } = require('./observation');
const { validateRequest, legacyRoute, resolveClassState } = require('./route');
const { defaultRoute } = require('./status');
const { DEFAULT_ENTRY_RISK } = require('./decay');
const { ValidationError, validateConfig, validateMeasurements, tierStatistics, ensureFinite, qualifies, classifyOutcome } = require('./statistics');

const HISTORY_LIMIT = 50;

// Minimum total n if every *additional* observation passes. The failure
// indicator counts failed rows, irrespective of how many retries each needed.
// Match the clipped Hoeffding upper bound in statistics.js, including at 1.
function requiredCount(config, risk, failed = 0) {
  const threshold = config.failureThresholds[risk];
  if (risk === 3 || threshold === 0) return null;
  const log = ensureFinite(Math.log(2 / (config.confidenceDelta / 12)), 'Hoeffding log');
  const acceptable = n => Math.min(1, failed / n + Math.sqrt(log / (2 * n))) <= threshold;
  let low = Math.max(config.minSamples, failed);
  let high = low;
  while (!acceptable(high)) {
    if (high === Number.MAX_SAFE_INTEGER) return null;
    high = Math.min(Number.MAX_SAFE_INTEGER, high * 2);
  }
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    if (acceptable(mid)) high = mid;
    else low = mid + 1;
  }
  return low;
}

function targets(group, ledger, playbook, epoch, request) {
  const { class: taskClass, risk } = group;
  const state = resolveClassState(request || { class: taskClass, risk, epoch }, playbook);
  if (state.guard) return { blocked: state.guard.reason };
  const entry = request ? state.selected : state.live;
  const decision = request
    ? legacyRoute(request, ledger, playbook, state)
    : defaultRoute(taskClass, ledger, playbook, epoch);
  if (['safety', 'refusal', 'recertify'].includes(decision.action)) {
    return { blocked: decision.reason || decision.source || decision.action };
  }
  if (!decision.tier) return { blocked: 'request-required' };
  if (decision.action !== 'probe') return { incumbent: decision.tier };
  if (request && (!request.recurring || request.horizon < 2)) return { blocked: 'no-reuse-planned' };
  return { incumbent: entry.provenance, lower: decision.tier };
}

function collectionPlan({ ledger, playbook, config, request }) {
  const active = validateConfig(config);
  if (!active.enabled) throw new ValidationError('collect requires an enabled, calibrated config');
  const epoch = active.bindingEpoch;
  if (request !== undefined) {
    request = validateRequest(request);
    if (request.epoch !== epoch) throw new ValidationError('request epoch does not match calibrated bindingEpoch');
  }
  validateMeasurements(ledger.observations, active);
  const thresholds = [0, 1, 2, 3].map(risk => requiredCount(active, risk));
  const groups = new Map();
  function group(taskClass, risk) {
    const key = taskClass + '/' + risk;
    if (!groups.has(key)) groups.set(key, { class: taskClass, risk, rows: [] });
    return groups.get(key);
  }
  if (request) group(request.class, request.risk);
  else {
    for (const entry of playbook.entries) group(entry.class, entry.risk ?? DEFAULT_ENTRY_RISK);
  }
  for (const row of ledger.observations) {
    if (row.epoch !== epoch) continue;
    if (request && (row.class !== request.class || row.risk !== request.risk)) continue;
    group(row.class, row.risk).rows.push(row);
  }

  const cells = [];
  const plans = [];
  for (const key of [...groups.keys()].sort()) {
    const bucket = groups.get(key);
    const { class: taskClass, risk, rows } = bucket;
    const target = targets(bucket, ledger, playbook, epoch, request);
    if (!target.blocked && rows.some(row =>
      (row.executed === target.incumbent || row.executed === target.lower) &&
      classifyOutcome(row.outcome) === 'unknown')) target.blocked = 'unresolved-outcomes';
    if (!target.blocked && thresholds[risk] === null) target.blocked = 'no-finite-sample-target';
    const steps = [];
    for (const executed of ['T3', 'T2', 'T1']) {
      const observed = rows.filter(row => row.executed === executed);
      const n = observed.length;
      const failed = observed.filter(row => row.failures > 0).length;
      const stats = tierStatistics(observed, executed, active);
      const minimum = thresholds[risk];
      const total = failed ? requiredCount(active, risk, failed) : minimum;
      const additionalPasses = total === null || stats?.unknown ? null : Math.max(0, total - n);
      const safe = qualifies(stats, risk, active);
      const role = executed === target.incumbent ? 'incumbent' : executed === target.lower ? 'lower' : null;
      const required = !target.blocked && role !== null;
      cells.push({ class: taskClass, risk, epoch, executed, role, n, failed, minimum, additionalPasses,
        unknown: stats?.unknown ?? 0, failureUpper: stats?.unknown ? null : stats?.failureUpper ?? null, safe, required });
      if (required && !safe) steps.push({ executed, role, additionalPasses });
    }
    let action = 'review-shadow-results';
    if (target.blocked) action = 'hold';
    else if (!request) action = 'check-request';
    else if (steps.length) action = 'collect-under-review';
    const plan = { class: taskClass, risk, ...target, action, steps };
    if (action === 'collect-under-review') {
      plan.instructions = [
        'Evaluate in shadow on an approved, isolated task set. This plan has no dispatch authority.',
        'Use distinct representative tasks with the same class, risk and epoch. Check the same acceptance tests on both tiers when comparing them.',
        'Shadow only observes the chosen tier. Use independently approved offline trials to fill gaps at the other tier.',
        'Record actual executed tiers, costs, retries and failures with unique observation IDs. Stop and quarantine a referenced entry on failure.'
      ];
      if (target.lower && risk > active.maxProbeRisk) {
        plan.instructions.push('Above maxProbeRisk. Only review existing measurements or separately approved offline evaluations. Do not probe live tasks.');
      }
    }
    plans.push(plan);
  }
  const required = cells.filter(cell => cell.required);
  const missing = required.filter(cell => !cell.safe).length;
  const blocked = plans.filter(plan => plan.blocked).length;
  return {
    schemaVersion: 1, epoch, thresholds, cells, plans,
    summary: { required: required.length, missing, blocked, ready: required.length > 0 && !missing && !blocked },
    guidance: groups.size
      ? 'Coverage only. Keep shadow until the routing decision, safety checks and economic comparison have been reviewed.'
      : 'Supply --request with a real task to plan collection before the first measurement.'
  };
}

// The parser deliberately sorts observations by ID for routing. The history
// command instead follows the LOG table, where appends are newest first.
function logTable(text) {
  const ledger = parseLedger(text);
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => line.startsWith('## LOG'));
  const header = lines.findIndex((line, i) => i > start && /^\s*\|.*\|\s*$/.test(line));
  return { ledger, lines, header, measured: lines[header].split('|').map(v => v.trim()).includes('obs_id') };
}

function recentHistory({ ledgerText, limit = HISTORY_LIMIT }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_LIMIT) {
    throw new ValidationError('history limit must be an integer from 1 to 50');
  }
  const { ledger, lines, header, measured } = logTable(ledgerText);
  const total = measured ? ledger.observations.length : ledger.legacy.length;
  let rows = ledger.legacy.slice(0, limit);
  if (measured) {
    const byId = new Map(ledger.observations.map(row => [row.obsId, row]));
    rows = lines.slice(header + 2, header + 2 + Math.min(total, limit)).map(line => {
      const row = byId.get(line.split('|')[8].trim());
      if (!row) throw new StateError('LOG order does not match parsed observations');
      return row;
    });
  }
  return { schemaVersion: 1, format: measured ? 'measured' : 'legacy', total, limit, rows };
}

// New file only. A seven-column observation has no measured cost or epoch.
// Preserve the complete original file and carry over its explicit PRIORS.
function initMeasured({ out, source }) {
  for (const file of [out, ...(source === undefined ? [] : [source])]) {
    if (typeof file !== 'string' || !file.trim() || file === '-' || file.includes('\0')) {
      throw new ValidationError('init-measured requires --out and optional --ledger file paths');
    }
  }
  let priors = [];
  let legacyRows = 0;
  if (source !== undefined) {
    const { ledger, measured } = logTable(fs.readFileSync(source, 'utf8'));
    if (measured) throw new StateError('source is already measured. Keep using its complete history.');
    priors = ledger.priors;
    legacyRows = ledger.legacy.length;
  }
  const text = [
    '# Routing Ledger', '', '## PRIORS', '', '| class | default tier | evidence |', '|---|---|---|',
    ...priors.map(p => `| ${p.class} | ${p.defaultTier} | ${p.evidence} |`),
    '', '## LOG (newest first, retain all measured rows)', '', MEASURED_HEADER, MEASURED_SEPARATOR, ''
  ].join('\n');
  parseLedger(text);
  const target = path.resolve(out);
  try {
    fs.writeFileSync(target, text, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new StateError('destination already exists. Choose a new ledger path.');
    throw error;
  }
  return { schemaVersion: 1, ledger: target, priors: priors.length, legacyRowsAtSource: legacyRows, observations: 0 };
}

module.exports = { collectionPlan, recentHistory, initMeasured };
