'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { route, resolveClassState } = require('../core/engine/route');
const { status } = require('../core/engine/status');
const { replay } = require('../core/engine/replay');
const { exportPosterior } = require('../core/engine/export');
const config = require('../benchmarks/synthetic-v1.config.json');

const taskClass = 'fix-widget-cli';
const epoch = config.bindingEpoch;
const ledger = {
  priors: [{ class: taskClass, defaultTier: 'T1', evidence: 'previous runs' }],
  observations: [], legacy: []
};
const book = (risk, changes = {}) => ({ entries: [{
  id: 'PB-1', class: taskClass, status: 'live', bindingEpoch: epoch, hits: 0,
  provenance: 'T3', floor: null, ...(risk === undefined ? {} : { risk }), ...changes
}] });
const request = (risk, cite = true) => ({
  class: taskClass, risk, epoch, recurring: true, critical: false, horizon: 10,
  rubric: { ambiguity: 1, reasoning: 1, blastRadius: 1, riskSurface: risk },
  ...(cite ? { playbook: 'PB-1' } : {})
});
const policies = ['legacy', 'shadow', 'optimize'];

test('class or request risk 3 forces safety before priors, probes and recertification', () => {
  for (const bindingEpoch of [epoch, 'previous']) {
    for (const policy of policies) {
      for (const cite of [true, false]) {
        for (const [declared, incoming] of [[3, 0], [3, 1], [3, 2], [3, 3], [0, 3], [undefined, 3]]) {
          const playbook = book(declared, { bindingEpoch });
          const d = route({ request: request(incoming, cite), ledger, playbook, config, policy });
          for (const decision of [d.legacy, d.recommended, d.effective]) {
            assert.equal(decision.tier, 'T3');
            assert.equal(decision.action, 'safety');
          }
        }
      }
    }
    const playbook = book(3, { bindingEpoch, provenance: 'T1' });
    const view = status({ ledger, playbook, epoch }).classes[0].route;
    assert.equal(view.tier, 'T3');
    assert.equal(view.decay.recertify, false);
    assert.equal(view.decay.decayDue, false);
    const exported = exportPosterior({ ledger, playbook, epoch, format: 'json' }).value;
    assert.equal(exported.routes[0].tier, 'T3');
  }
});

test('an explicit class risk conflict blocks the route in either direction', () => {
  for (const declared of [0, 1, 2]) {
    for (const incoming of [0, 1, 2]) {
      if (incoming === declared) continue;
      for (const cite of [true, false]) {
        for (const policy of policies) {
          const input = { ledger, config, playbook: book(declared), request: request(incoming, cite), policy };
          const result = route(input);
          assert.deepEqual(result.effective, { tier: 'T3', action: 'refusal', reason: 'class-risk-mismatch' });
          assert.deepEqual(result.recommended, result.effective);
        }
      }
    }
  }
});

test('an omitted entry cannot fall through to a cheap prior after an epoch change', () => {
  const playbook = book(1, { bindingEpoch: 'previous', provenance: 'T2' });
  for (const policy of policies) {
    const d = route({ request: request(1, false), ledger, playbook, config, policy });
    assert.deepEqual(d.effective, { tier: 'T3', action: 'refusal', reason: 'recertification-required' });
  }
  const cited = route({ request: request(1), ledger, playbook, policy: 'legacy' });
  assert.equal(cited.effective.tier, 'T2');
  assert.equal(cited.effective.action, 'recertify');
});

test('only string identifiers can select or look up a class', () => {
  const playbook = book(0, { status: 'quarantined' });
  const input = { ledger, playbook, policy: 'legacy' };
  assert.throws(() => route({ ...input, request: { ...request(0, false), class: [taskClass] } }), /request\.class/);
  assert.throws(() => resolveClassState({ class: [taskClass] }, playbook), /request\.class/);
  assert.throws(() => route({ ...input, request: { ...request(0), playbook: ['PB-1'] } }), /request\.playbook/);
  assert.throws(() => route({ ...input, request: request(0), playbook: book('3') }), /invalid playbook risk/);
});

const outcome = resourceCost => ({ resourceCost, failures: 0, incidentLoss: 0, escalations: 0 });
const scenarios = risks => risks.map((risk, i) => JSON.stringify({
  id: 'task-' + i, request: request(risk), outcomes: { T1: outcome(1), T2: outcome(2), T3: outcome(10) }
})).join('\n');

test('incompatible successes cannot complete a downgrade, even with two existing hits', () => {
  const playbook = book(0, { hits: 2 });
  const result = replay({ jsonl: scenarios([2, 2, 2, 3]), ledger, playbook, config, evolvePlaybook: true });
  assert.equal(result.lifecycle.decays, 0);
  assert.equal(result.lifecycle.hits, 0);
  assert.equal(result.finalPlaybook[0].hits, 2);
  assert.equal(result.finalPlaybook[0].provenance, 'T3');
  const invalid = scenarios([0]).replace('"task-0"', '["task-0"]');
  assert.throws(() => replay({ jsonl: invalid, ledger, playbook, config }), /id is invalid/);
});

test('untagged historical entries retain the conservative five-hit requirement', () => {
  const playbook = book(undefined);
  const result = replay({ jsonl: scenarios([0, 0, 0, 0, 0]), ledger, playbook, config, evolvePlaybook: true });
  assert.deepEqual(result.decisions.map(d => d.playbookChange), ['hit', 'hit', 'hit', 'hit', 'decay']);
});

test('a quarantined class cannot update an unrelated playbook during replay', () => {
  const playbook = book(0, { status: 'quarantined' });
  playbook.entries.push(...book(0, { id: 'PB-2', class: 'other-task' }).entries);
  const scenario = JSON.parse(scenarios([0]));
  scenario.request.playbook = 'PB-2';
  scenario.outcomes.T3.failures = 1;
  const result = replay({ jsonl: JSON.stringify(scenario), ledger, playbook, config, evolvePlaybook: true });
  assert.equal(result.decisions[0].action, 'refusal');
  assert.equal(result.lifecycle.quarantines, 0);
  assert.equal(result.finalPlaybook[1].status, 'live');
});

test('verified lower-tier exploits can earn a downgrade under optimize', () => {
  const observations = ['T3', 'T2'].flatMap(tier => Array.from({ length: 300 }, (_, i) => ({
    ...outcome(tier === 'T3' ? 10 : 2), date: '2026-10-01', class: taskClass, predicted: tier, executed: tier,
    epoch, risk: 0, outcome: 'pass', playbook: 'PB-1', obsId: tier + '-' + i
  })));
  const result = replay({ jsonl: scenarios([0, 0, 0]), ledger: { ...ledger, observations },
    playbook: book(0), config, policy: 'optimize', evolvePlaybook: true });
  assert.ok(result.decisions.every(d => d.action === 'exploit' && d.tier === 'T2'));
  assert.equal(result.lifecycle.decays, 1);
  assert.equal(result.finalPlaybook[0].provenance, 'T2');
  assert.equal(result.finalPlaybook[0].hits, 0);
});
