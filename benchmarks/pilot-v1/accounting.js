'use strict';

// Frozen pilot design. A failed arm would need real retry outcomes before we
// could compare complete strategies at equal acceptance.
const assert = require('node:assert/strict');
const { route } = require('../../core/engine/route');
const { replay } = require('../../core/engine/replay');

function validatePilot(tasks, rows, distill) {
  const expected = new Set();
  for (const [name, ids] of Object.entries(tasks.classes)) {
    assert.equal(ids.length, 3);
    ids.forEach((id, i) => {
      assert.equal(tasks.tasks[id].class, name);
      assert.equal(id[1], String(i + 1), 'instances must follow fixture order');
      expected.add(`${id}-t3cold-r1`);
      expected.add(`${id}-t1cold-r1`);
      if (i > 0) {
        expected.add(`${id}-t1cold-r2`);
        expected.add(`${id}-t1pb-r1`);
        expected.add(`${id}-t1pb-r2`);
      }
    });
  }
  assert.equal(expected.size, 36);
  for (const row of rows) {
    assert.equal(row.run, `${row.task}-${row.arm}-${row.rep}`);
    assert.ok(expected.delete(row.run), `unexpected or duplicate run: ${row.run}`);
    assert.equal(row.accepted, true, `missing retry costs for ${row.run}`);
  }
  assert.equal(expected.size, 0, 'missing pilot runs');
  assert.deepEqual(distill.map(d => d.class).sort(), ['A', 'B', 'C'], 'expected one distillation per class');
  for (const { usage } of [...rows, ...distill]) {
    for (const field of ['usdWarm', 'usd']) {
      assert.ok(Number.isFinite(usage[field]) && usage[field] > 0, `invalid ${field}`);
    }
  }
}

// The three classes have independent histories. Start each with no entries,
// introduce its entry only after a successful first solve, then replay both
// reuses in dependency order. A replicate never adds another hit.
function replayPilot({ scenarios, ledger, playbook, config }) {
  assert.deepEqual(ledger, { priors: [], legacy: [], observations: [] });
  assert.equal(scenarios.length, 9);
  assert.equal(playbook.entries.length, 3);
  const classes = [];
  for (const entry of playbook.entries) {
    assert.equal(entry.hits, 0);
    assert.equal(entry.risk, 1);
    assert.equal(entry.provenance, 'T2');
    const [first, ...later] = scenarios.filter(s => s.request.class === entry.class);
    assert.deepEqual([first, ...later].map(s => s.request.horizon), [3, 2, 1]);
    assert.equal(first.request.playbook, undefined);
    assert.ok(later.every(s => s.request.playbook === entry.id));
    const initial = route({ request: first.request, ledger, playbook: { entries: [] }, config, policy: 'shadow' }).effective;
    assert.equal(initial.tier, 'T2');
    assert.equal(initial.reason, 'rubric');
    const chosen = first.outcomes[initial.tier];
    assert.equal(chosen.failures, 0);
    const observation = {
      ...chosen, date: first.date, obsId: first.id, class: entry.class, predicted: initial.tier,
      executed: initial.tier, outcome: 'pass', playbook: '\u2014', risk: first.request.risk, epoch: first.request.epoch
    };
    const result = replay({
      jsonl: later.map(s => JSON.stringify(s)).join('\n'), ledger: { ...ledger, observations: [observation] },
      playbook: { entries: [entry] }, config, policy: 'shadow', evolvePlaybook: true
    });
    assert.ok(result.decisions.every(d => d.tier === 'T1' && d.action === 'probe'));
    classes.push({
      class: entry.class, first: first.id, entryAfterFirst: entry.id,
      probes: result.decisions.map(d => d.id), decays: result.lifecycle.decays,
      executionMilliUSD: Number((chosen.resourceCost + result.totals.resourceCost).toFixed(4))
    });
  }
  return classes;
}

// Sum one per-task mean per arm, keeping half-microdollars from paired runs.
// The same three distillations belong to the protocol alone, exactly once.
function costs(tasks, rows, distill, field) {
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  const usd = n => Number(n.toFixed(7));
  const pct = n => Number((100 * n).toFixed(4));
  const arm = (task, name) => {
    const samples = rows.filter(r => r.task === task && r.arm === name);
    return sum(samples.map(r => r.usage[field])) / samples.length;
  };
  const total = (first, later) => usd(sum(Object.values(tasks.classes).flatMap(ids =>
    ids.map((id, i) => arm(id, i === 0 ? first : later)))));
  const frontier = total('t3cold', 't3cold');
  const fast = total('t1cold', 't1cold');
  const switchOnly = total('t3cold', 't1cold');
  const execution = total('t3cold', 't1pb');
  const creation = usd(sum(distill.map(d => d.usage[field])));
  const protocol = usd(execution + creation);
  return {
    frontier, fast, switchOnly, execution, creation, protocol,
    executionSavingVsFrontierPct: pct(1 - execution / frontier),
    savingVsFrontierPct: pct(1 - protocol / frontier),
    extraVsFastPct: pct(protocol / fast - 1),
    extraVsSwitchOnlyPct: pct(protocol / switchOnly - 1)
  };
}

module.exports = { validatePilot, replayPilot, costs };
