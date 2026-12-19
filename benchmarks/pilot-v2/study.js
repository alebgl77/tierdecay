'use strict';

const { route } = require('../../core/engine/route');
const { requiredHits } = require('../../core/engine/decay');
const { task, families } = require('./fixtures');

const strategies = ['high', 'fast', 'sameRouteNoEntry', 'fastThenHigh', 'protocol', 'protocolThenHigh'];
const hitsNeeded = requiredHits(1);

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function total(values) {
  return values.reduce((sum, v) => {
    check(Number.isSafeInteger(sum + v), 'cost exceeds safe integer range');
    return sum + v;
  }, 0);
}

function timestamp(value) {
  check(typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value, 'timestamps require UTC ISO format with milliseconds');
  return Date.parse(value);
}

function validEntry(source) {
  const text = source.trim();
  return text.length > 0 && text.split(/\r?\n/).filter(s => s.trim()).length <= 15;
}

function validateReceipt(receipt, expected, state) {
  check(receipt && typeof receipt === 'object' && !Array.isArray(receipt), 'receipt required');
  const { run, model, effort, receiptId, startedAt, endedAt, billedMicroUsd, extraMicroUsd } = receipt;
  check(run === expected.run, 'expected ' + expected.run + ', received ' + run);
  check(Object.keys(receipt).length === 8, 'unexpected receipt fields');
  for (const token of [model, effort, receiptId]) {
    check(typeof token === 'string' && /^\S+$/.test(token), 'missing receipt ID, resolved model or effort');
  }
  check(!state.ids.has(receiptId), 'duplicate receipt ID');
  state.ids.add(receiptId);
  const start = timestamp(startedAt), end = timestamp(endedAt);
  check(start >= state.lastEnd && end > start, 'out-of-order or overlapping attempts');
  state.lastEnd = end;
  check(Number.isSafeInteger(billedMicroUsd) && billedMicroUsd > 0
    && Number.isSafeInteger(extraMicroUsd) && extraMicroUsd >= 0, 'costs must be integer micro-USD with a positive bill');
  const role = ['high', 'distill'].includes(expected.arm) ? 'high' : 'fast';
  const binding = JSON.stringify([model, effort]);
  check(!state.bindings[role] || state.bindings[role] === binding, 'model or effort drift');
  state.bindings[role] = binding;
  check(state.bindings.fast !== state.bindings.high, 'fast and high bindings must differ');
  return total([billedMicroUsd, extraMicroUsd]);
}

function summarize(tasks, strategy) {
  const attempts = tasks.flatMap(row => row[strategy]);
  const accepted = tasks.filter(row => row[strategy].some(r => r.arm !== 'distill' && r.accepted)).map(row => row.id);
  const cost = total(attempts.map(r => r.cost));
  return {
    tasks: tasks.length, accepted: accepted.length, attempts: attempts.length,
    rejectedTasks: tasks.filter(row => !accepted.includes(row.id)).map(row => row.id),
    totalMicroUsd: cost,
    distillationMicroUsd: total(attempts.filter(r => r.arm === 'distill').map(r => r.cost)),
    microUsdPerAcceptedTask: accepted.length ? cost / accepted.length : null
  };
}

function compare(rows) {
  const summaries = Object.fromEntries(strategies.map(s => [s, summarize(rows, s)]));
  const comparisons = {};
  for (const control of ['high', 'fast', 'sameRouteNoEntry', 'fastThenHigh']) {
    const policy = control === 'fastThenHigh' ? 'protocolThenHigh' : 'protocol';
    const a = summaries[policy], b = summaries[control];
    const lost = a.rejectedTasks.filter(id => !b.rejectedTasks.includes(id));
    const delta = b.totalMicroUsd - a.totalMicroUsd;
    comparisons[control] = { policy, savedMicroUsd: delta, lost, cheaperAtMatchedCoverage: !lost.length && a.accepted > 0 && delta > 0 };
  }
  const rescued = rows.filter(r => r.protocol.some(a => a.arm === 'withEntry' && a.accepted) && !r.fast[0].accepted).map(r => r.id);
  const trace = rows.map(r => ({ task: r.id, tier: r.decision.tier, action: r.decision.action, change: r.change }));
  return {
    summaries, comparisons, rescued, trace,
    meetsPilotRule: rescued.length > 0 && rows.some(r => r.decision.action === 'exploit' && r.protocol[0].accepted)
      && Object.values(comparisons).every(c => c.cheaperAtMatchedCoverage)
  };
}

// A generator defines both the collection plan and the analysis contract.
// A missing measurement stops the run, including failed attempts.
function* schedule() {
  const studies = {};
  const allRows = [];
  let sequence = 0;
  for (const prefix of Object.keys(families)) {
    const rows = [];
    let entry = null, text = '';
    for (let i = 1; i <= 6; i++) {
      const id = prefix + i, cls = task(id).name;
      const request = {
        class: cls, risk: 1, critical: false, recurring: true, horizon: 7 - i, epoch: 'pilot-v2',
        rubric: { ambiguity: 1, reasoning: 2, blastRadius: 0, riskSurface: 1 },
        ...(entry?.status === 'live' ? { playbook: entry.id } : {})
      };
      const decision = route({
        request, ledger: { priors: [], legacy: [], observations: [] },
        playbook: { entries: entry ? [entry] : [] }, policy: 'legacy'
      }).effective;
      const useEntry = decision.tier === 'T1';
      check(!useEntry || (entry?.status === 'live' && text), 'missing entry for T1');
      const issue = (arm, context = '') => ({ run: id + '-' + arm, id, arm, context });
      const trials = {};
      // Rotate the starting arm to reduce systematic wall-clock ordering bias.
      const arms = useEntry ? ['high', 'fast', 'withEntry'] : ['high', 'fast'];
      const offset = sequence++ % arms.length;
      for (const arm of [...arms.slice(offset), ...arms.slice(0, offset)]) {
        trials[arm] = yield issue(arm, arm === 'withEntry' ? text : '');
      }
      const { high, fast, withEntry } = trials;
      const chosen = useEntry ? withEntry : high;
      const protocol = [chosen];
      let change = null;
      if (i === 1 && high.accepted) {
        const distill = yield issue('distill', high.source);
        protocol.push(distill);
        if (distill.accepted) {
          entry = { id: 'PB-1', class: cls, risk: 1, bindingEpoch: request.epoch, status: 'live', provenance: 'T2', hits: 0 };
          text = distill.source;
          change = 'created';
        } else change = 'invalid-entry';
      } else if (useEntry && !chosen.accepted) {
        entry.status = 'quarantined';
        entry.floor = 'T1';
        change = 'quarantine';
      } else if (decision.action === 'probe' && ++entry.hits >= hitsNeeded) {
        entry.provenance = 'T1';
        entry.hits = 0;
        change = 'decay';
      }
      rows.push({
        id, decision, change, high: [high], fast: [fast], protocol,
        sameRouteNoEntry: [useEntry ? fast : high],
        fastThenHigh: fast.accepted ? [fast] : [fast, high],
        protocolThenHigh: useEntry && !chosen.accepted ? [chosen, high] : protocol
      });
    }
    studies[families[prefix].name] = compare(rows);
    allRows.push(...rows);
  }
  const overall = compare(allRows);
  return { studies, hitsNeeded, overall: { summaries: overall.summaries, comparisons: overall.comparisons },
    meetsPilotRule: Object.values(studies).every(c => c.meetsPilotRule) };
}

function consume(records, { partial = false, nextReceipt } = {}) {
  const state = { ids: new Set(), lastEnd: -Infinity, bindings: {} };
  const flow = schedule();
  let step = flow.next();
  const costs = [];
  for (const row of records) {
    check(!step.done, 'unexpected measurement after completion');
    check(row && typeof row.accepted === 'boolean' && typeof row.source === 'string', 'invalid recorded grade');
    const cost = validateReceipt(row.receipt, step.value, state);
    if (step.value.arm === 'distill') check(row.accepted === validEntry(row.source), 'entry validity mismatch');
    costs.push(cost);
    step = flow.next({ arm: step.value.arm, accepted: row.accepted, source: row.source, cost });
  }
  if (!step.done) {
    check(partial, 'incomplete study, expected ' + step.value.run);
    if (nextReceipt !== undefined) validateReceipt(nextReceipt, step.value, state);
    return { next: step.value };
  }
  return {
    next: null, status: 'operator-supplied receipts, modeled policy costs',
    attemptsRecorded: records.length, campaignSpendMicroUsd: total(costs), ...step.value
  };
}

module.exports = { consume, validEntry };
