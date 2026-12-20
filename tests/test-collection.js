'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseLedger, observationRow, StateError } = require('../core/engine/markdown');
const { appendObservation, MEASURED_HEADER, MEASURED_SEPARATOR } = require('../core/engine/observation');
const { collectionPlan, recentHistory, initMeasured } = require('../core/engine/collection');
const { route } = require('../core/engine/route');
const { tierStatistics, ValidationError } = require('../core/engine/statistics');
const pilot = require('../benchmarks/pilot-v1/pilot-v1.config.json');
const synthetic = require('../benchmarks/synthetic-v1.config.json');

let count = 0;
function test(name, fn) {
  fn();
  console.log(`ok ${++count} - ${name}`);
}
const taskClass = 'add-command-cli';
const ledger = { priors: [], observations: [], legacy: [] };
const request = {
  class: taskClass, risk: 0, critical: false, recurring: true, horizon: 20,
  epoch: pilot.bindingEpoch, playbook: 'PB-1',
  rubric: { ambiguity: 1, reasoning: 1, blastRadius: 1, riskSurface: 0 }
};
const entry = { class: taskClass, id: 'PB-1', provenance: 'T3', status: 'live', risk: 0,
  hits: 0, bindingEpoch: pilot.bindingEpoch, floor: null };
const base = { config: pilot, ledger, playbook: { entries: [entry] }, request };
function row(id, overrides = {}) {
  return {
    class: taskClass, date: '2026-10-01', outcome: 'pass', playbook: 'PB-1', risk: 0,
    epoch: pilot.bindingEpoch, obsId: 'obs-' + id, predicted: 'T3', executed: 'T2',
    resourceCost: 4, escalations: 0, failures: 0, incidentLoss: 0, ...overrides
  };
}
const withRows = observations => ({ ...base, ledger: { ...ledger, observations } });
const cell = (report, tier) => report.cells.find(c => c.executed === tier);
const generate = (n, make) => Array.from({ length: n }, (_, i) => make(i));

test('independent safety minima account for confidence, configured samples and clipped bounds', () => {
  const plan = collectionPlan(base);
  assert.deepEqual(plan.thresholds, [11, 18, 69, null]);
  assert.deepEqual(plan.summary, { required: 2, missing: 2, blocked: 0, ready: false });
  assert.deepEqual(plan.plans[0].steps.map(s => [s.executed, s.additionalPasses]), [['T3', 11], ['T2', 11]]);
  assert.equal(plan.plans[0].action, 'collect-under-review');
  assert.equal(cell(plan, 'T1').required, false);
  for (const risk of [0, 1, 2]) {
    const n = plan.thresholds[risk];
    const evaluate = k => tierStatistics(generate(k, i => row(i, { risk })), 'T2', pilot).failureUpper;
    assert.ok(evaluate(n - 1) > pilot.failureThresholds[risk]);
    assert.ok(evaluate(n) <= pilot.failureThresholds[risk]);
  }
  const permissive = { ...pilot, minSamples: 1, failureThresholds: [1, 1, 0, 0] };
  assert.deepEqual(collectionPlan({ ...base, config: permissive }).thresholds, [1, 1, null, null]);
  const strict = { ...pilot, failureThresholds: [0, 0, 0, 0] };
  const impossible = collectionPlan({ ...base, config: strict });
  assert.equal(impossible.plans[0].action, 'hold');
  assert.equal(cell(impossible, 'T2').additionalPasses, null);
});

test('cells isolate actual execution, risk, class and epoch even on an empty candidate', () => {
  const rows = [
    row(1), row(2, { risk: 1 }), row(3, { class: 'other-task' }),
    row(4, { epoch: 'previous', resourceCost: 9999 })
  ];
  const before = structuredClone(rows);
  const plan = collectionPlan(withRows(rows));
  assert.equal(cell(plan, 'T3').n, 0);
  assert.equal(cell(plan, 'T2').n, 1);
  assert.equal(cell(plan, 'T2').additionalPasses, 10);
  assert.deepEqual(rows, before);
  const all = collectionPlan({ ...withRows(rows), request: undefined });
  assert.equal(all.plans.length, 3);
  assert.equal(all.plans.find(p => p.class === taskClass && p.risk === 0).action, 'check-request');
  assert.equal(all.plans.find(p => p.risk === 1).action, 'hold');
  assert.ok(all.cells.every(c => c.epoch === pilot.bindingEpoch));
  const noState = collectionPlan({ config: pilot, ledger, playbook: { entries: [] } });
  assert.equal(noState.summary.ready, false);
  assert.match(noState.guidance, /--request/);
});

test('failed tasks increase the additional pass count and retries count once per row', () => {
  const rows = generate(11, i => row(i, i === 0 ? { outcome: 'fail', failures: 2 } : {}));
  const c = cell(collectionPlan(withRows(rows)), 'T2');
  assert.equal(c.failed, 1);
  assert.ok(c.additionalPasses > 0);
  assert.equal(c.safe, false);
  const extra = generate(c.additionalPasses, i => row(i + 11));
  assert.equal(cell(collectionPlan(withRows(rows.concat(extra.slice(1)))), 'T2').safe, false);
  assert.equal(cell(collectionPlan(withRows(rows.concat(extra))), 'T2').safe, true);
});

test('the plan respects safety, missing references, recertification and sticky floors', () => {
  for (const [req, pb] of [
    [{ critical: true }, {}], [{ recurring: false }, {}], [{ horizon: 1 }, {}],
    [{}, { risk: 3 }], [{ playbook: undefined }, { risk: 3 }], [{}, { risk: 1 }],
    [{}, { status: 'quarantined' }], [{}, { floor: 'T3' }], [{}, { bindingEpoch: 'old' }],
    [{ playbook: undefined }, { bindingEpoch: 'old' }],
    [{ risk: 3, rubric: { ...request.rubric, riskSurface: 3 } }, {}]
  ]) {
    const plan = collectionPlan({ ...base, request: { ...request, ...req }, playbook: { entries: [{ ...entry, ...pb }] } });
    assert.equal(plan.plans[0].action, 'hold', JSON.stringify([req, pb]));
    assert.equal(plan.summary.required, 0);
    assert.deepEqual(plan.plans[0].steps, []);
  }
  const noRef = collectionPlan({ ...base, request: { ...request, playbook: undefined } });
  assert.equal(noRef.summary.required, 1);
  assert.equal(noRef.plans[0].lower, undefined);
  assert.throws(() => collectionPlan({ ...base, request: { ...request, playbook: 'PB-2' } }), StateError);
});

test('invalid active measurements, disabled configuration and epoch mismatch are rejected', () => {
  assert.throws(() => collectionPlan(withRows([row(1, { resourceCost: pilot.costCap + 1 })])), ValidationError);
  assert.throws(() => collectionPlan(withRows([row(1), row(1)])), /duplicate/);
  assert.throws(() => collectionPlan({ ...base, config: { enabled: false, calibrated: false } }), /calibrated/);
  assert.throws(() => collectionPlan({ ...base, request: { ...request, epoch: 'old' } }), /epoch/);
});

test('observing T3 alone cannot fill the T2 gap. Paired coverage allows a reviewed probe', () => {
  const epoch = synthetic.bindingEpoch;
  const empty = { ...base, config: synthetic, request: { ...request, epoch },
    playbook: { entries: [{ ...entry, bindingEpoch: epoch }] } };
  assert.deepEqual(collectionPlan(empty).thresholds, [13, 20, 78, null]);
  assert.equal(route({ ...empty, policy: 'optimize' }).effective.tier, 'T3');
  const observations = generate(100, i => row(i, { epoch, executed: 'T3', resourceCost: 9 }));
  const seen = { ...empty, ledger: { ...ledger, observations } };
  const gap = collectionPlan(seen);
  assert.equal(route({ ...seen, policy: 'optimize' }).effective.tier, 'T3');
  assert.deepEqual(gap.plans[0].steps, [{ role: 'lower', executed: 'T2', additionalPasses: 13 }]);
  observations.push(...generate(13, i => row(i + 100, { epoch })));
  const complete = collectionPlan(seen);
  assert.equal(complete.summary.ready, true);
  assert.equal(complete.plans[0].action, 'review-shadow-results');
  assert.equal(route({ ...seen, policy: 'optimize' }).effective.tier, 'T2');
  for (const tier of ['T2', 'T3']) {
    observations.push(row(113, { epoch, executed: tier, outcome: 'unverified' }));
    const unresolved = collectionPlan(seen);
    assert.equal(unresolved.summary.ready, false);
    assert.equal(unresolved.plans[0].blocked, 'unresolved-outcomes');
    assert.equal(cell(unresolved, tier).unknown, 1);
    assert.equal(cell(unresolved, tier).safe, false);
    assert.equal(cell(unresolved, tier).additionalPasses, null);
    assert.equal(route({ ...seen, policy: 'optimize' }).effective.tier, 'T3');
    observations.pop();
  }
  observations.push(row(113, { epoch, executed: 'T1', outcome: 'unverified' }));
  assert.equal(collectionPlan(seen).summary.ready, true);
  assert.equal(route({ ...seen, policy: 'optimize' }).effective.tier, 'T2');
});

test('a positive exploration score cannot override a higher configured sample floor', () => {
  const epoch = synthetic.bindingEpoch;
  const observations = generate(50, i => row(i, { epoch, executed: 'T3', resourceCost: 9 }));
  observations.push(...generate(13, i => row(i + 50, { epoch })));
  const inputs = { ...withRows(observations), config: { ...synthetic, minSamples: 50 },
    request: { ...request, epoch }, playbook: { entries: [{ ...entry, bindingEpoch: epoch }] } };
  assert.equal(cell(collectionPlan(inputs), 'T2').additionalPasses, 37);
  const decision = route({ ...inputs, policy: 'optimize' }).effective;
  assert.ok(decision.voi > synthetic.minimumVoi);
  assert.equal(decision.tier, 'T3');
  observations.push(...generate(37, i => row(i + 63, { epoch })));
  assert.equal(route({ ...inputs, policy: 'optimize' }).effective.tier, 'T2');
});

test('history follows physical order while all 69 risk-2 measurements remain usable', () => {
  const records = generate(69, i => row(69 - i, { risk: 2, resourceCost: 0.00000017 }));
  const ledgerText = ['## LOG', MEASURED_HEADER, MEASURED_SEPARATOR, ...records.map(observationRow)].join('\r\n');
  const recent = recentHistory({ ledgerText });
  assert.equal(recent.total, 69);
  assert.deepEqual(recent.rows, records.slice(0, 50));
  assert.deepEqual(recentHistory({ ledgerText, limit: 1 }).rows, [records[0]]);
  for (const limit of [0, -1, 51, 2.5, '5']) assert.throws(() => recentHistory({ ledgerText, limit }), ValidationError);
  const full = parseLedger(ledgerText);
  const plan = collectionPlan({ ...base, ledger: full, request: undefined, playbook: { entries: [{ ...entry, risk: 2 }] } });
  assert.equal(cell(plan, 'T2').safe, true);
  assert.equal(cell(plan, 'T2').n, 69);
});

test('initialization is exclusive, preserves priors and never invents measured rows', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-collection-'));
  try {
    const source = path.join(temp, 'source.md');
    const out = path.join(temp, 'observed.md');
    const raw = fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy-ledger.md'), 'utf8');
    fs.writeFileSync(source, raw);
    assert.deepEqual(recentHistory({ ledgerText: raw }).rows, parseLedger(raw).legacy);
    assert.throws(() => initMeasured({ out: source, source }), StateError);
    assert.throws(() => initMeasured({ out: '' }), ValidationError);
    const result = initMeasured({ out, source });
    assert.equal(result.legacyRowsAtSource, 2);
    const created = fs.readFileSync(out, 'utf8');
    assert.deepEqual(parseLedger(created), { ...ledger, priors: parseLedger(raw).priors });
    assert.equal(recentHistory({ ledgerText: created }).format, 'measured');
    assert.equal(fs.readFileSync(source, 'utf8'), raw);
    assert.throws(() => initMeasured({ out }), StateError);
    assert.throws(() => initMeasured({ out: path.join(temp, 'new.md'), source: out }), /already measured/);
    assert.equal(fs.readFileSync(out, 'utf8'), created);
    appendObservation(out, row(1));
    assert.deepEqual(recentHistory({ ledgerText: fs.readFileSync(out, 'utf8') }).rows, [row(1)]);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('CLI starts an empty measured ledger, previews a pair and preserves history precision', () => {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-collection-cli-'));
  const out = path.join(temp, 'observed.md');
  const cli = args => spawnSync(process.execPath, ['bin/tierdecay.js', ...args], { cwd: root, encoding: 'utf8' });
  try {
    const init = ['init-measured', '--out', out];
    assert.equal(cli(init).status, 0);
    assert.equal(cli(init).status, 3);
    const args = ['collect', '--ledger', out, '--playbook', 'tests/fixtures/legacy-playbook.md',
      '--config', 'benchmarks/synthetic-v1.config.json', '--request', 'tests/fixtures/golden-request.json'];
    const initial = cli(args);
    assert.equal(initial.status, 0, initial.stderr);
    assert.deepEqual(JSON.parse(initial.stdout).plans[0].steps.map(s => s.additionalPasses), [20, 20]);
    appendObservation(out, row(1, { class: 'add-adapter-cli', epoch: 'synthetic-v1', risk: 1, resourceCost: 0.00000017 }));
    assert.deepEqual(JSON.parse(cli(args).stdout).plans[0].steps.map(s => s.additionalPasses), [19, 20]);
    const recent = cli(['history', '--ledger', out, '--limit', '1']);
    assert.equal(JSON.parse(recent.stdout).rows[0].resourceCost, 0.00000017);
    assert.equal(cli(['history', '--ledger', out, '--limit', '51']).status, 2);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

console.log('1..' + count);
