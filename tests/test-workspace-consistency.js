'use strict';

// Each check uses real files and the public CLI or MCP handler. No live models.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { statePaths, resolveEpoch } = require('../core/engine/workspace');
const { createServer } = require('../core/engine/mcp');
const { doctor } = require('../core/engine/doctor');
const { appendObservation } = require('../core/engine/observation');

const ROOT = path.resolve(__dirname, '..');
const source = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const portable = { ledger: '.tierdecay/ledger.md', playbook: '.tierdecay/playbook.md' };
const native = { ledger: '.claude/routing-ledger.md', playbook: '.claude/skills/repo-playbook/SKILL.md' };
const configPath = '.tierdecay/router-config.json';
const config = JSON.parse(source('benchmarks/synthetic-v1.config.json'));
const request = {
  class: 'fix-api-client', risk: 1, recurring: true, critical: false, epoch: config.bindingEpoch,
  horizon: 5, rubric: { ambiguity: 0, reasoning: 1, blastRadius: 1, riskSurface: 1 }
};
const book = '# Playbook\n\n## PATTERNS\n\n### PB-1 · fix-api-client\nprovenance: T3 2026-10 · hits: 0\nrisk: 1\nepoch: old\nWHEN: fixing an API.\nDO: edit.\nVERIFY: run tests.\n\n## QUARANTINE\n';

let count = 0;
function test(name, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tierdecay-state-'));
  try {
    fn(root);
    console.log(`ok ${++count} - ${name}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function put(root, file, content) {
  const dest = path.join(root, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content, { mode: 0o600 });
}
function seed(root, pair) {
  put(root, pair.ledger, source('core/ledger.template.md'));
  put(root, pair.playbook, source(pair === native ? 'tests/fixtures/legacy-playbook.md' : 'core/playbook.template.md'));
}
function cli(root, args, expected = 0) {
  const run = spawnSync(process.execPath, [path.join(ROOT, 'bin/tierdecay.js'), ...args, '--root', root],
    { encoding: 'utf8', input: JSON.stringify(request) });
  assert.equal(run.status, expected, run.stderr || run.stdout);
  return expected > 1 ? run.stderr : JSON.parse(run.stdout);
}
function mcp(server, name, args = {}) {
  return server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'tierdecay_' + name, arguments: args } }).result;
}

for (const [first, second] of [[native, portable], [portable, native]]) {
  test(`adding ${second.ledger} requires a complete, coherent state selection`, (root) => {
    seed(root, first);
    const server = createServer({ root, allowAppend: true });
    const before = mcp(server, 'route', { request }).structuredContent.effective;
    assert.equal(before.tier, first === native ? 'T3' : 'T1');
    seed(root, second);
    assert.throws(() => statePaths(root, { ledger: native.ledger }), /ambiguous routing history/);
    assert.throws(() => statePaths(root, { playbook: portable.playbook }), /ambiguous routing history/);
    assert.throws(() => statePaths(root, { ledger: native.ledger, playbook: portable.playbook }), /mixed routing history/);
    assert.throws(() => statePaths(root, { ledger: portable.ledger, playbook: native.playbook }), /mixed routing history/);
    assert.match(cli(root, ['route', '--request', '-'], 3), /--ledger and --playbook/);
    const report = cli(root, ['doctor'], 1);
    assert.equal(report.healthy, false);
    assert.ok(report.checks.some(c => c.id === 'state-layout' && c.status === 'fail'));
    for (const name of ['route', 'status', 'playbook', 'export', 'record']) {
      const response = mcp(server, name, { request, class: request.class, format: 'json' });
      assert.equal(response.isError, true);
      assert.match(response.content[0].text, /ambiguous routing history/);
    }
    assert.equal(mcp(server, 'doctor').structuredContent.healthy, false);
    const choose = ['--ledger', native.ledger, '--playbook', native.playbook];
    assert.equal(cli(root, ['route', '--request', '-', ...choose]).effective.reason, 'quarantined-class');
    const selected = createServer({ root, overrides: native });
    assert.equal(mcp(selected, 'route', { request }).structuredContent.effective.tier, 'T3');
    assert.equal(doctor({ root, overrides: native }).healthy, true);
    assert.equal(doctor({ root, overrides: portable }).healthy, true);
    assert.equal(fs.readFileSync(path.join(root, native.playbook), 'utf8'), source('tests/fixtures/legacy-playbook.md'));
  });
}

test('a quarantine survives discovery even if its ledger disappeared', (root) => {
  seed(root, portable);
  put(root, native.playbook, source('tests/fixtures/legacy-playbook.md'));
  assert.equal(doctor({ root }).healthy, false);
  assert.throws(() => statePaths(root), /ambiguous routing history/);
});

test('active epoch reaches CLI and MCP views, including a running server after a config edit', (root) => {
  seed(root, portable);
  put(root, portable.playbook, book);
  const server = createServer({ root });
  assert.equal(mcp(server, 'status').structuredContent.classes[0].route.action, 'probe');
  put(root, configPath, JSON.stringify(config));
  assert.equal(doctor({ root }).epoch, config.bindingEpoch);
  assert.equal(cli(root, ['status']).classes[0].route.action, 'recertify');
  assert.equal(cli(root, ['export', '--format', 'json']).routes[0].action, 'recertify');
  const out = path.join(root, 'exported');
  const exportSkill = () => {
    const result = cli(root, ['export', '--format', 'skills', '--out', out]);
    return fs.readFileSync(path.join(out, result.written[0], 'SKILL.md'), 'utf8');
  };
  assert.match(exportSkill(), /recertify at T3/);
  put(root, portable.playbook, book.replace('risk: 1', 'risk: 3'));
  assert.match(exportSkill(), /safety at T3/);
  put(root, portable.playbook, book);
  const route = mcp(server, 'route', { request: { ...request, playbook: 'PB-1' } }).structuredContent.effective;
  assert.equal(route.action, 'recertify');
  assert.equal(mcp(server, 'status').structuredContent.classes[0].route.action, route.action);
  assert.equal(mcp(server, 'playbook', { class: request.class }).structuredContent.decay.recertify, true);
  assert.equal(mcp(server, 'export', { format: 'json' }).structuredContent.routes[0].action, route.action);
  assert.equal(mcp(server, 'status', { epoch: 'old' }).structuredContent.classes[0].route.action, 'probe');
  assert.equal(cli(root, ['status', '--epoch', 'old']).classes[0].route.action, 'probe');
  assert.ok(doctor({ root, epoch: 'old' }).checks.some(c => c.id === 'binding-epoch' && c.status === 'warn'));
  assert.equal(mcp(server, 'playbook', { class: [request.class] }).isError, true);
  assert.equal(mcp(server, 'playbook', { class: request.class, epoch: '' }).isError, true);
  put(root, configPath, JSON.stringify({ ...config, enabled: false, calibrated: false }));
  assert.equal(resolveEpoch(statePaths(root)), undefined);
  assert.equal(mcp(server, 'playbook', { class: request.class }).structuredContent.decay.recertify, false);
});

test('doctor and routing apply the same measurement caps only to active rows', (root) => {
  seed(root, portable);
  put(root, portable.ledger, source('tests/fixtures/measured-ledger.md'));
  put(root, configPath, JSON.stringify(config));
  const row = { date: '2026-11-08', class: request.class, predicted: 'T3', executed: 'T3',
    outcome: 'pass', escalations: 0, playbook: '\u2014', obsId: 'old', risk: 1, epoch: 'old',
    resourceCost: config.costCap + 1, failures: 0, incidentLoss: 0 };
  appendObservation(path.join(root, portable.ledger), row);
  assert.equal(doctor({ root }).healthy, true);
  appendObservation(path.join(root, portable.ledger), { ...row, obsId: 'too-high', epoch: config.bindingEpoch });
  const bad = cli(root, ['doctor'], 1);
  assert.equal(bad.healthy, false);
  const failure = bad.checks.find(c => c.id === 'measurements');
  assert.equal(failure.status, 'fail');
  assert.match(failure.detail, /costCap for too-high/);
  assert.match(cli(root, ['route', '--request', '-'], 2), /costCap for too-high/);
  assert.equal(mcp(createServer({ root }), 'doctor').structuredContent.healthy, false);
});

test('invalid active config and missing explicit file do not silently disable recertification', (root) => {
  seed(root, portable);
  assert.throws(() => resolveEpoch(statePaths(root, { config: 'missing.json' })), /not found/);
  assert.match(cli(root, ['status', '--epoch', 'preview', '--config', 'missing.json'], 2), /not found/);
  put(root, 'invalid.json', 'false');
  assert.match(cli(root, ['route', '--request', '-', '--config', 'invalid.json'], 2), /config must be an object/);
  assert.equal(doctor({ root, overrides: { config: 'missing.json' } }).healthy, false);
  put(root, configPath, JSON.stringify({ ...config, bindingEpoch: '' }));
  assert.match(cli(root, ['status'], 2), /bindingEpoch/);
  assert.equal(mcp(createServer({ root }), 'export', { format: 'json' }).isError, true);
  assert.equal(doctor({ root }).healthy, false);
});

if (process.platform !== 'win32') {
  for (const [first, second] of [['claude', 'agents'], ['agents', 'claude']]) {
    test(`installer warns on ${first} then ${second} and preserves existing state`, (root) => {
      const install = (target) => {
        const run = spawnSync('bash', [path.join(ROOT, 'install.sh'), target], { cwd: root, encoding: 'utf8' });
        assert.equal(run.status, 0, run.stderr || run.stdout);
        return run.stdout;
      };
      install(first);
      const original = first === 'claude' ? native : portable;
      put(root, original.playbook, source('tests/fixtures/legacy-playbook.md'));
      assert.match(install(second), /Mixed routing histories/);
      assert.equal(doctor({ root }).healthy, false);
      assert.equal(fs.readFileSync(path.join(root, original.playbook), 'utf8'), source('tests/fixtures/legacy-playbook.md'));
      assert.equal(mcp(createServer({ root, overrides: original }), 'route', { request }).structuredContent.effective.tier, 'T3');
    });
  }
}
console.log(`1..${count}`);
