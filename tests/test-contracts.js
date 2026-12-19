'use strict';

// Protocol examples run against the public CLI and MCP stdio, without network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const conforms = require('./contracts/schema-check');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const request = JSON.parse(read('tests/fixtures/golden-request.json'));
const observation = JSON.parse(read('tests/contracts/observation.json'));
const scenarios = read('benchmarks/synthetic-v1.jsonl').trim().split(/\r?\n/).map(JSON.parse);
const state = ['--ledger', 'tests/fixtures/measured-ledger.md', '--playbook', 'tests/fixtures/legacy-playbook.md',
  '--config', 'benchmarks/synthetic-v1.config.json'];

function cli(args, input = '', exit = 0) {
  const run = spawnSync(process.execPath, ['bin/tierdecay.js', ...args], { cwd: root, encoding: 'utf8', input });
  if (run.error) throw run.error;
  assert.equal(run.status, exit, args.join(' ') + '\n' + input + '\n' + run.stderr);
  if (exit) {
    assert.equal(run.stdout, '');
    assert.ok(run.stderr.trim());
  } else assert.equal(run.stderr, '');
  return run.stdout;
}
function asJSON(text) {
  assert.match(text, /^[^\r\n]+\n$/);
  const object = JSON.parse(text);
  assert.equal(object.schemaVersion, 1);
  return object;
}

const commands = {
  request: ['route', '--request', '-', ...state],
  observation: ['observe', '--observation', '-'],
  scenario: ['replay', '--scenario', '-', ...state]
};
function example(kind, input, exit = 0) {
  assert.equal(conforms(kind, input), exit === 0, kind + ': ' + JSON.stringify(input));
  return cli(commands[kind], JSON.stringify(input), exit);
}

const decision = asJSON(example('request', request));
assert.ok(conforms('decision', decision));
assert.deepEqual(decision.effective, decision.legacy);
assert.deepEqual(decision, JSON.parse(read('tests/fixtures/golden-shadow-route.json')));
for (const policy of ['legacy', 'optimize']) {
  const value = asJSON(cli([...commands.request, '--policy', policy], JSON.stringify(request)));
  assert.ok(conforms('decision', value));
  assert.equal(value.policy, policy);
  assert.deepEqual(value.effective, policy === 'optimize' ? value.recommended : value.legacy);
}
for (const patch of [{ risk: 2 }, { class: [request.class] }, { playbook: ['PB-1'] }, { epoch: '' },
  { horizon: Number.MAX_SAFE_INTEGER + 1 }, { extra: true }, { rubric: { ...request.rubric, blastRadius: 3 } }]) {
  example('request', { ...request, ...patch }, 2);
}
for (const patch of [{ schemaVersion: 2 }, { stateHash: 'invalid' }, { warnings: [0] },
  { effective: { ...decision.effective, tier: 'T0' } }, { recommended: { ...decision.recommended, action: 'invalid' } }]) {
  assert.equal(conforms('decision', { ...decision, ...patch }), false);
}
assert.ok(conforms('decision', { ...decision, extension: true }));
console.log('ok 1 - request and decision contracts, all three policies');

const row = example('observation', observation);
assert.equal(row, '| 2024-02-29 | add-adapter-cli | T1 | T2 | pass | 1 | PB-1 | example-1 | 4.25 | 0 | 0 | 1 | synthetic-v1 |\n');
example('observation', { ...observation, outcome: 'fail', failures: 1, playbook: '\u2014' });
for (const patch of [{ failures: 1 }, { outcome: 'fail' }, { date: '2025-02-29' }, { obsId: 'id 2' },
  { resourceCost: '4.25' }, { executed: 'T0' }, { epoch: 'x|y' }, { outcome: 'a|b' }]) {
  example('observation', { ...observation, ...patch }, 2);
}
console.log('ok 2 - observation JSON, measured Markdown and calendar dates');

for (const record of scenarios) assert.ok(conforms('scenario', record));
const replay = asJSON(cli(commands.scenario, scenarios.map(s => JSON.stringify(s)).join('\r\n')));
assert.ok(conforms('replay', replay));
assert.deepEqual(replay, JSON.parse(read('tests/fixtures/golden-shadow-replay.json')));
assert.equal(replay.scenarios, scenarios.length);
assert.deepEqual(replay.decisions.map(d => d.id), scenarios.map(s => s.id));
assert.equal(conforms('replay', { ...replay, totals: { ...replay.totals, probes: -1 } }), false);
assert.equal(conforms('replay', { ...replay, decisions: [{ ...replay.decisions[0], executed: 'T0' }] }), false);
const [first] = scenarios;
const { T1, T2 } = first.outcomes;
example('scenario', { ...first, outcomes: { T1, T2 } }, 4);
example('scenario', { ...first, outcomes: [] }, 2);
example('scenario', { ...first, outcomes: { ...first.outcomes, T2: null } }, 2);
example('scenario', { ...first, id: 'bad id' }, 2);
example('scenario', { ...first, outcomes: { ...first.outcomes, T0: T1 } }, 2);
example('scenario', { ...first, request: { ...request, recurring: 'true' } }, 2);
console.log('ok 3 - scenario JSONL, replay schema, missing and unknown tiers');

const requests = [
  ['route', { request }], ['validate_observation', { observation }],
  ['status', {}], ['export', { format: 'json' }], ['route', { request: { ...request, epoch: '' } }]
].map(([name, args], id) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
  params: { name: 'tierdecay_' + name, arguments: args } }));
const replies = cli(['mcp', ...state], requests.join('\n') + '\n').trim().split('\n').map(JSON.parse);
assert.deepEqual(replies.map(r => r.id), requests.map((_, i) => i));
const [route, observe, status, table] = replies.map(r => r.result.structuredContent);
assert.deepEqual(route, decision);
assert.equal(observe.row + '\n', row);
assert.deepEqual(status, asJSON(cli(['status', ...state])));
assert.deepEqual(table, asJSON(cli(['export', '--format', 'json', ...state])));
assert.equal(replies[4].result.isError, true);
console.log('ok 4 - real MCP stdio matches CLI route, observation, status and JSON export');
console.log('1..4');
