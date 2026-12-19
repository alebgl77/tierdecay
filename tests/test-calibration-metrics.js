'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { parseLedger } = require('../core/engine/markdown');
const { validateConfig, validateMeasurements } = require('../core/engine/statistics');
const { calibrate } = require('../core/engine/calibrate');
const { metrics } = require('../core/engine/metrics');
const config = require('../examples/observability/policy.json');
const dashboard = require('../examples/observability/grafana.json');

const root = path.resolve(__dirname, '..');
const measuredPath = 'tests/fixtures/measured-ledger.md';
const fixture = parseLedger(fs.readFileSync(path.join(root, measuredPath), 'utf8'));
const input = { ledger: fixture, config };
const sample = fixture.observations[0];
const ledger = observations => ({ priors: [], legacy: [], observations });
const rows = (...overrides) => ledger(overrides.map((changes, i) => ({ ...sample, obsId: 'row-' + i, ...changes })));
const snapshot = (data, policy = config) => metrics({ledger:data, config:policy, format:'json'});
let count = 0;
function test(name, fn) {
  fn();
  console.log('ok ' + (++count) + ' - ' + name);
}

test('propose bounds for review without enabling a policy or changing evidence', () => {
  const before = JSON.stringify(input);
  const report = calibrate(input);
  assert.equal(report.status, 'review');
  assert.equal(report.unknown, 0);
  assert.deepEqual(report.cells, { measured: 2, blocked: 0, sampled: 1, withinFailureBound: 0 });
  assert.deepEqual(report.changes, [{field:'costCap',from:3,to:4}]);
  assert.deepEqual(report.proposal, { ...config, costCap: 4 });
  assert.equal(JSON.stringify(input), before);
  const enabled = { ...report.proposal, enabled:true, calibrated:true };
  validateMeasurements(fixture.observations, validateConfig(enabled));
  const unchanged = calibrate({...input,config:enabled});
  assert.deepEqual(unchanged.changes, []);
  assert.equal(unchanged.proposal.enabled, false);
  assert.equal(unchanged.proposal.calibrated, false);
  assert.equal(enabled.enabled, true);
});

test('keep measured maxima, including outliers, without shrinking existing bounds', () => {
  const data = rows({}, {outcome:'fail', failures:7, escalations:3, incidentLoss:11, resourceCost:3.00000017},
    {epoch:'previous', resourceCost:500, failures:50, outcome:'fail'});
  const report = calibrate({ledger:data,config});
  assert.deepEqual(report.proposal, {...config, costCap:3.00000017, incidentCap:11, maximumFailures:7, maximumEscalations:3});
  assert.equal(report.changes.length, 4);
  assert.deepEqual(report.skipped, {legacy:0,otherEpoch:1});
  assert.equal(snapshot(data).totals.overCap, 1);
});

test('insufficient data, other epochs and legacy rows cannot calibrate an exact cell', () => {
  const data = rows({}, {executed:'T2'}, {risk:2}, {class:'other-class'}, {epoch:'previous'});
  const result = calibrate({ledger:data,config});
  assert.equal(result.status, 'collect');
  assert.equal(result.proposal, null);
  assert.equal(result.cells.measured, 4);
  const legacy = parseLedger(fs.readFileSync(path.join(root,'tests/fixtures/legacy-ledger.md'),'utf8'));
  for (const empty of [legacy,ledger([]),rows({epoch:'old'})]) {
    const report = calibrate({ledger:empty,config});
    assert.equal(report.proposal, null);
    assert.equal(report.observed.costCap, null);
    assert.equal(report.skipped.legacy, empty.legacy.length);
    const totals = snapshot(empty).totals;
    assert.equal(totals.observations, 0);
    assert.equal(totals.acceptanceRate, null);
    assert.equal(totals.lossPerAccepted, null);
  }
});

test('the confidence bound is separate from the sample floor', () => {
  const data = n => rows(...Array.from({length:n}, () => ({})));
  assert.equal(calibrate({ledger:data(17),config}).cells.withinFailureBound, 0);
  assert.equal(calibrate({ledger:data(18),config}).cells.withinFailureBound, 1);
});

test('unclassified outcomes block their entire cell while preserving all measured peaks', () => {
  const unverified = rows(...Array.from({ length: 20 }, () => ({ outcome: 'unverified' })));
  const incomplete = calibrate({ ledger: unverified, config });
  assert.equal(incomplete.status, 'collect');
  assert.equal(incomplete.unknown, 20);
  assert.deepEqual(incomplete.cells, { measured: 1, blocked: 1, sampled: 0, withinFailureBound: 0 });

  const pending = [
    ...Array.from({ length: 18 }, () => ({})),
    { outcome: 'unverified', resourceCost: 9, incidentLoss: 12 },
    { outcome: 'pending', failures: 6, escalations: 4 },
    { outcome: 'pending', epoch: 'previous', resourceCost: 500, executed: 'T2' }
  ];
  const data = rows(...pending);
  const report = calibrate({ ledger: data, config });
  assert.equal(report.status, 'collect');
  assert.equal(report.proposal, null);
  assert.equal(report.observations, 20);
  assert.equal(report.unknown, 2);
  assert.equal(report.unknown, snapshot(data).totals.unknown);
  assert.deepEqual(report.cells, { measured: 1, blocked: 1, sampled: 0, withinFailureBound: 0 });
  assert.deepEqual(report.observed, { costCap: 9, incidentCap: 12, maximumFailures: 6, maximumEscalations: 4 });

  const clean = Array.from({ length: 18 }, () => ({ executed: 'T2' }));
  const mixed = calibrate({ ledger: rows(...pending, ...clean), config });
  assert.equal(mixed.status, 'review');
  assert.equal(mixed.unknown, 2);
  assert.deepEqual(mixed.cells, { measured: 2, blocked: 1, sampled: 1, withinFailureBound: 1 });
  assert.deepEqual(mixed.proposal, { ...config, ...report.observed });
});

test('cost per accepted task counts all attempts and uses executed tiers', () => {
  const data = rows({resourceCost:2}, {resourceCost:4, executed:'T2', outcome:'fail',
    failures:3, escalations:2, incidentLoss:5}, {epoch:'old', resourceCost:500});
  const view = snapshot(data);
  assert.deepEqual(view.totals, {
    observations:2, accepted:1, rejected:1, unknown:0, failures:3, escalations:2, incidents:1, overCap:1,
    resourceCost:6, incidentLoss:5, fullyLoadedLoss:20, acceptanceRate:0.5, costPerAccepted:6, lossPerAccepted:20
  });
  const t2 = view.groups.find(group => group.tier === 'T2' && group.risk === 1);
  assert.equal(t2.rejected, 1);
  assert.equal(t2.costPerAccepted, null);
  assert.equal(t2.acceptanceRate, 0);
  assert.equal(t2.fullyLoadedLoss, 18);
  assert.deepEqual(view, snapshot(ledger([...data.observations].reverse())));
});

test('labels stay bounded and unknown outcomes suppress ambiguous ratios', () => {
  const epoch = 'private-epoch';
  const policy = {...config, bindingEpoch:epoch, costUnit:'private-unit'};
  const data = rows({epoch}, {epoch, class:'private-class', obsId:'private-id',
    outcome:'private-verdict',playbook:'private-text'});
  const json = snapshot(data, policy);
  const prom = metrics({ledger:data, config:policy});
  assert.doesNotMatch(prom + JSON.stringify(json), /private-|bindings-a|add-adapter-cli|row-0/);
  assert.equal(json.groups.length, 12);
  assert.equal(json.totals.unknown, 1);
  for (const key of ['acceptanceRate','costPerAccepted','lossPerAccepted']) assert.equal(json.totals[key], null);
  assert.doesNotMatch(prom, /^tierdecay_(acceptance_ratio|cost_per_accepted_task|loss_per_accepted_task)\{/m);
});

test('malformed or incoherent inputs fail before producing any result', () => {
  for (const fn of [metrics,calibrate]) {
    for (const invalid of [null, {enabled:false,calibrated:false}, {...config,enabled:true},
      {...config, minSamples:0}, {...config, confidenceDelta:0}, {...config, failureThresholds:[0,1,1,1]}]) {
      assert.throws(() => fn({...input,config:invalid}), {exitCode:2});
    }
    for (const invalid of [rows({risk:4}),rows({date:'2026-02-29'}),rows({failures:1}),rows({resourceCost:-1}),
      rows({epoch:'old',failures:1}),rows({class:['private-name']}),rows({obsId:'item'},{obsId:'item'})]) {
      assert.throws(() => fn({...input,ledger:invalid}), {exitCode:2});
    }
  }
  assert.throws(() => metrics({...input,format:'csv'}), {exitCode:2});
  assert.throws(() => snapshot(rows({escalations:Number.MAX_SAFE_INTEGER},{escalations:1})), {exitCode:2});
  assert.throws(() => snapshot(rows({resourceCost:Number.MAX_VALUE},{resourceCost:Number.MAX_VALUE})), {exitCode:2});
});

test('Prometheus samples are finite, unique, labeled gauges used by the dashboard', () => {
  const text = metrics(input);
  assert.ok(text.endsWith('\n'));
  const samples = new Set(), types = new Set(), names = new Set();
  for (const line of text.trimEnd().split('\n')) {
    if (line.startsWith('# HELP ')) continue;
    if (line.startsWith('# TYPE ')) {
      assert.match(line, /^# TYPE tierdecay_\w+ gauge$/);
      types.add(line.split(' ')[2]);
      continue;
    }
    const [key, number] = line.split(' ');
    assert.match(key, /^tierdecay_\w+\{(?:tier="T[123]",risk="[0123]"|reason="(?:legacy|other_epoch)")\}$/);
    assert.ok(Number.isFinite(Number(number)));
    assert.ok(!samples.has(key));
    samples.add(key);
    const name = key.split('{')[0];
    assert.ok(types.has(name));
    names.add(name);
  }
  assert.equal(samples.size, 2 + 11 * 12 + 3 * 2);
  assert.match(text, /^tierdecay_resource_cost\{tier="T2",risk="1"\} 4$/m);
  assert.equal(dashboard.panels.length, 6);
  for (const panel of dashboard.panels) {
    for (const target of panel.targets) {
      const terms = target.expr.match(/tierdecay_\w+/g);
      assert.ok(terms && terms.every(term => names.has(term)), target.expr);
    }
  }
});

test('CLI reports match the two core functions', () => {
  const run = (...args) => {
    const result = spawnSync(process.execPath, ['bin/tierdecay.js', ...args, '--ledger',measuredPath,
      '--playbook','tests/fixtures/legacy-playbook.md','--config','examples/observability/policy.json'],
      {cwd:root,encoding:'utf8'});
    assert.equal(result.status,0,result.stderr);
    return result.stdout;
  };
  assert.deepEqual(JSON.parse(run('calibrate')), calibrate(input));
  assert.deepEqual(JSON.parse(run('metrics','--format','json')), snapshot(fixture));
  assert.equal(run('metrics'),metrics(input));
});

console.log('1..' + count);
