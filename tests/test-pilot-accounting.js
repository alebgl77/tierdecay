'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { validatePilot, costs, replayPilot } = require('../benchmarks/pilot-v1/accounting');
const { parseLedger, parsePlaybook } = require('../core/engine/markdown');
const { permutation } = require('../core/engine/bench');
const pilot = path.resolve(__dirname, '../benchmarks/pilot-v1');
const read = file => fs.readFileSync(path.join(pilot, file), 'utf8');
const records = name => read(`data/${name}.jsonl`).trim().split(/\r?\n/).map(JSON.parse);
const rows = records('results');
const distill = records('distill');
const scenarios = records('scenarios');
const tasks = JSON.parse(read('tasks.json'));
const summary = JSON.parse(execFileSync(process.execPath, [path.join(pilot, 'analyze.js'), '--check'], { encoding: 'utf8' }));
const { warm, raw, chronological, probes, decays } = summary.accounting;

// Independently account in half-microdollars. Each cell has one or two
// measurements, each recorded to the nearest microdollar.
for (const [field, totals] of [['usdWarm', warm], ['usd', raw]]) {
  const units = r => Math.round(r.usage[field] * 1e6) * 2;
  const charged = distill.reduce((sum, d) => sum + units(d), 0);
  const counts = new Map();
  for (const r of rows) {
    const key = r.task + r.arm;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const ref = { frontier: 0, fast: 0, switchOnly: 0, execution: 0, creation: charged };
  for (const r of rows) {
    const n = units(r) / counts.get(r.task + r.arm);
    const first = r.task.endsWith('1');
    if (r.arm === 't3cold') ref.frontier += n;
    if (r.arm === 't1cold') ref.fast += n;
    if (r.arm === (first ? 't3cold' : 't1cold')) ref.switchOnly += n;
    if (r.arm === (first ? 't3cold' : 't1pb')) ref.execution += n;
  }
  ref.protocol = ref.execution + charged;
  for (const [key, value] of Object.entries(ref)) assert.equal(totals[key], value / 2e6, field + '/' + key);
  const pct = x => Number((100 * x).toFixed(4));
  assert.equal(totals.savingVsFrontierPct, pct(1 - ref.protocol / ref.frontier));
  assert.equal(totals.extraVsFastPct, pct(ref.protocol / ref.fast - 1));
  assert.equal(totals.extraVsSwitchOnlyPct, pct(ref.protocol / ref.switchOnly - 1));
}
assert.equal(warm.creation, 0.236746);
assert.equal(warm.fast, 1.0615235);
assert.equal(warm.protocol, 1.465166);
assert.equal(raw.protocol, 2.553414);
const more = distill.map((d, i) => i ? d : { ...d, usage: { ...d.usage, usdWarm: d.usage.usdWarm + 1 } });
const increased = costs(tasks, rows, more, 'usdWarm');
assert.equal(increased.protocol, 2.465166);
for (const key of ['frontier', 'fast', 'switchOnly', 'execution']) assert.equal(increased[key], warm[key]);

assert.throws(() => validatePilot(tasks, rows.slice(1), distill), /missing pilot/);
assert.throws(() => validatePilot(tasks, rows.concat(rows[0]), distill), /duplicate run/);
assert.throws(() => validatePilot(tasks, rows, [distill[0], distill[0], distill[1]]), /one distillation/);
assert.throws(() => validatePilot(tasks, [{ ...rows[0], accepted: false }, ...rows.slice(1)], distill), /retry costs/);
assert.throws(() => validatePilot(tasks, rows, [{ ...distill[0], usage: {} }, ...distill.slice(1)]), /invalid usd/);

assert.equal(probes, 6);
assert.equal(decays, 0);
assert.equal(chronological.length, 3);
for (const [i, group] of chronological.entries()) {
  const [first, ...reuses] = tasks.classes[group.class].map(id => 'pilot-' + id);
  assert.equal(group.first, first);
  assert.equal(group.entryAfterFirst, 'PB-' + (i + 1));
  assert.deepEqual(group.probes, reuses);
  assert.equal(group.decays, 0);
}
const args = {
  ledger: parseLedger(read('state/ledger.md')), playbook: parsePlaybook(read('state/playbook.md')),
  config: JSON.parse(read('pilot-v1.config.json'))
};
assert.throws(() => replayPilot({ ...args, scenarios: scenarios.slice().reverse() }), assert.AssertionError);
let premature = 0;
for (let i = 0; i < 20; i++) {
  const order = i === 0 ? scenarios : permutation(scenarios.length, 7 + i).map(j => scenarios[j]);
  const firstInClass = new Map();
  for (const { request } of order) {
    if (!firstInClass.has(request.class)) firstInClass.set(request.class, request);
  }
  if ([...firstInClass.values()].some(request => request.playbook)) premature++;
}
assert.equal(premature, 17);

// Compare the published rows, including their labels, with the derived data.
const readme = read('../../README.md');
const results = read('RESULTS.md');
for (const [label, key] of [
  ['Always fast, no entries', 'fast'], ['Frontier first, then fast without entries', 'switchOnly'],
  ['TierDecay replay including three entries', 'protocol'], ['Always frontier', 'frontier'],
  ['TierDecay execution', 'execution'], ['Three distillations', 'creation']
]) {
  const row = `| ${label} | ${warm[key].toFixed(7)} |`;
  if (!['execution', 'creation'].includes(key)) assert.ok(readme.includes(row), label);
  assert.ok(results.includes(`${row} ${raw[key].toFixed(7)} |`), label);
}
for (const doc of [readme, results]) {
  const line = doc.replace(/\s+/g, ' ');
  assert.ok(line.includes(`${warm.savingVsFrontierPct.toFixed(2)}% less than always frontier`));
  assert.ok(line.includes(`${warm.extraVsFastPct.toFixed(2)}% more than always fast`));
  assert.ok(line.includes(`increased cost by **${warm.extraVsSwitchOnlyPct.toFixed(2)}%**`));
  assert.ok(line.includes('zero permanent tier changes'));
}
console.log('PASS: pilot v1 records, chronological replay, distillation, comparators and published totals');
