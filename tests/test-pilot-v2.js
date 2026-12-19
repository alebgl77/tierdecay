'use strict';

// Synthetic receipts in this suite exercise accounting and policy transitions.
// Only the measured campaign can establish whether a playbook actually helps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { main, validate, grade } = require('../benchmarks/pilot-v2/harness');
const { consume } = require('../benchmarks/pilot-v2/study');
const { reference } = require('../benchmarks/pilot-v2/fixtures');

let count = 0;
function test(name, fn) {
  fn();
  console.log('ok ' + (++count) + ' - ' + name);
}

function receipt(next, n) {
  const high = ['high', 'distill'].includes(next.arm);
  const instant = tick => new Date(Date.UTC(2026, 0, 1, 0, 0, tick)).toISOString();
  return {
    run: next.run, model: high ? 'test-high' : 'test-fast', effort: 'default',
    receiptId: 'test-' + n, startedAt: instant(2 * n), endedAt: instant(2 * n + 1),
    billedMicroUsd: { high: 1000, fast: 500, withEntry: 100, distill: 70 }[next.arm], extraMicroUsd: 10
  };
}

function fixture(rejected = []) {
  const rows = [];
  for (;;) {
    const { next } = consume(rows, { partial: true });
    if (!next) return rows;
    const accepted = !rejected.includes(next.run);
    const source = next.arm === 'distill' ? (accepted ? 'entry' : '') : 'test-only';
    rows.push({ receipt: receipt(next, rows.length), source, accepted });
  }
}

test('all flawed candidates pass visible examples and fail hidden checks', () => {
  const v = validate();
  assert.equal(v.acceptedReferences, 12);
  assert.equal(v.rejectedBaselines, 12);
  assert.equal(v.tasks.reduce((n, r) => n + r.hiddenCases, 0), 258);
  for (const [id, cap] of [['R5', 1], ['W6', 2]]) {
    const clipped = reference(id) + '\nconst solve = module.exports; module.exports = x => Math.min(' + cap + ', solve(x));';
    assert.deepEqual(grade(id, clipped), { visible: true, accepted: false });
  }
});

test('grading does not inherit the operator environment', () => {
  const key = 'TIERDECAY_GRADER_TEST_SENTINEL';
  const previous = process.env[key];
  process.env[key] = 'test';
  try {
    assert.equal(grade('W1', `if (process.env.${key}) throw new Error('inherited');\n` + reference('W1')).accepted, true);
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});

const complete = fixture();
test('a risk-1 sequence creates once, probes four times and exploits at task six', () => {
  const report = consume(complete);
  assert.equal(report.attemptsRecorded, 36);
  assert.equal(report.hitsNeeded, 4);
  for (const study of Object.values(report.studies)) {
    assert.deepEqual(study.trace.map(row => row.action), ['route', 'probe', 'probe', 'probe', 'probe', 'exploit']);
    assert.equal(study.trace[4].change, 'decay');
    assert.equal(study.summaries.protocol.totalMicroUsd, 1010 + 80 + 5 * 110);
    assert.equal(study.summaries.protocol.distillationMicroUsd, 80);
    assert.equal(study.summaries.sameRouteNoEntry.totalMicroUsd, 1010 + 5 * 510);
    assert.equal(study.summaries.protocol.microUsdPerAcceptedTask, 1640 / 6);
  }
  assert.equal(report.overall.summaries.protocol.accepted, 12);
  assert.equal(report.campaignSpendMicroUsd, 2 * (6 * 1010 + 6 * 510 + 5 * 110 + 80));
  assert.equal(report.meetsPilotRule, false, 'no rescue');
  assert.equal(consume(fixture(['W2-fast', 'R5-fast'])).meetsPilotRule, true);
});

test('a failed post-downgrade execution cannot qualify even when every control also failed', () => {
  const rejected = ['W2-fast', 'R2-fast'];
  for (const prefix of ['W', 'R']) {
    for (const arm of ['high', 'fast', 'withEntry']) rejected.push(prefix + '6-' + arm);
  }
  const report = consume(fixture(rejected));
  for (const study of Object.values(report.studies)) {
    assert.ok(Object.values(study.comparisons).every(c => c.cheaperAtMatchedCoverage));
    assert.equal(study.trace[5].change, 'quarantine');
    assert.equal(study.meetsPilotRule, false);
  }
  assert.equal(report.meetsPilotRule, false);
});

test('failed probes quarantine the entry, retain expense and charge any fallback', () => {
  const report = consume(fixture(['W2-withEntry']));
  const w = report.studies['summarize-trace-windows'];
  assert.equal(w.trace[1].change, 'quarantine');
  assert.ok(w.trace.slice(2).every(t => t.tier === 'T3'));
  assert.equal(w.summaries.protocol.accepted, 5);
  assert.equal(w.summaries.protocol.totalMicroUsd, 5 * 1010 + 80 + 110);
  assert.equal(w.summaries.protocolThenHigh.accepted, 6);
  assert.equal(w.summaries.protocolThenHigh.totalMicroUsd, 6 * 1010 + 80 + 110);
  assert.deepEqual(w.comparisons.high.lost, ['W2']);
  assert.equal(w.comparisons.high.cheaperAtMatchedCoverage, false);
  assert.equal(report.meetsPilotRule, false);
});

test('failed seeds and malformed entries stay in the campaign', () => {
  const bad = fixture(['W1-distill', 'R1-high']);
  const report = consume(bad);
  assert.equal(report.attemptsRecorded, 25);
  assert.equal(report.overall.summaries.protocol.accepted, 11);
  assert.equal(report.overall.summaries.protocol.distillationMicroUsd, 80);
  const none = consume(fixture(complete.map(r => r.receipt.run)));
  assert.equal(none.overall.summaries.protocol.microUsdPerAcceptedTask, null);
  assert.equal(none.meetsPilotRule, false);
});

test('reject incomplete, reordered, overlapping and inconsistent receipts', () => {
  assert.throws(() => consume(complete.slice(0, -1)), /incomplete/);
  assert.throws(() => consume([...complete, complete[0]]), /after completion/);
  assert.throws(() => consume([complete[1], complete[0]]), /expected W1-high/);
  const changed = (i, update) => complete.map((r, j) => i === j ? { ...r, receipt: { ...r.receipt, ...update } } : r);
  assert.throws(() => consume(changed(1, { receiptId: 'test-0' })), /duplicate/);
  assert.throws(() => consume(changed(2, { startedAt: complete[0].receipt.startedAt })), /overlapping/);
  assert.throws(() => consume(changed(2, { endedAt: '2026-02-31T00:00:00.000Z' })), /timestamps/);
  assert.throws(() => consume(changed(2, { effort: 'other' })), /drift/);
  assert.throws(() => consume(changed(1, { model: 'test-high' })), /differ/);
  assert.throws(() => consume(changed(1, { extraMicroUsd: undefined })), /costs/);
  assert.throws(() => consume(changed(3, { billedMicroUsd: 0 })), /costs/);
  assert.throws(() => consume(changed(0, { billedMicroUsd: Number.MAX_SAFE_INTEGER })), /safe integer/);
  assert.throws(() => consume(complete.map((r, i) => i === 2 ? { ...r, source: 'line\n'.repeat(16) } : r)), /entry validity/);
});

test('prepare, record, report and verify an isolated campaign with synthetic bills', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-v2-test-'));
  const log = path.join(temp, 'results.jsonl'), bill = path.join(temp, 'receipt.json');
  try {
    let n = 0, id;
    do {
      const dir = path.join(temp, 'attempt-' + n);
      const event = main(['prepare', log, dir]);
      const [task, arm] = event.run.split('-');
      const brief = fs.readFileSync(path.join(dir, 'BRIEF.md'), 'utf8');
      assert.equal(brief.includes('Prior solution notes'), arm === 'withEntry');
      assert.equal(brief.includes('function windows(') || brief.includes('function retries('), arm === 'distill');
      assert.ok(!fs.existsSync(path.join(dir, 'fixtures.js')));
      if (arm === 'distill') fs.writeFileSync(path.join(dir, 'entry.md'), 'Resolve revisions before grouping.');
      else fs.writeFileSync(path.join(dir, 'solution.cjs'), reference(task, arm === 'fast'));
      const current = receipt({ run: event.run, arm }, n++);
      if (n === 1) {
        fs.writeFileSync(bill, JSON.stringify({ ...current, billedMicroUsd: 0 }));
        assert.throws(() => main(['record', log, path.join(temp, 'missing'), bill]), /costs/);
      }
      fs.writeFileSync(bill, JSON.stringify(current));
      if (n === 2) {
        const earlier = path.join(temp, 'attempt-0');
        assert.equal(fs.readFileSync(path.join(earlier, 'BRIEF.md'), 'utf8'), brief);
        assert.throws(() => main(['record', log, earlier, bill]), /run directory mismatch/);
      }
      id = main(['record', log, dir, bill]).next;
      if (n === 1) {
        assert.throws(() => main(['record', log, dir, bill]), /expected/);
        assert.throws(() => main(['report', log]), /incomplete/);
      }
    } while (id);
    assert.equal(n, 36);
    const report = main(['report', log]);
    assert.equal(report.gradesVerified, false);
    assert.deepEqual(main(['verify', log]), { ...report, gradesVerified: true });
    const lines = fs.readFileSync(log, 'utf8').trim().split('\n');
    const first = JSON.parse(lines[0]);
    lines[0] = JSON.stringify({ ...first, accepted: false });
    fs.writeFileSync(log, lines[0] + '\n');
    assert.throws(() => main(['verify', log]), /incomplete study/);
    fs.writeFileSync(log, lines.join('\n') + '\n');
    assert.throws(() => main(['verify', log]), /expected W2-fast, received W1-distill/);
    // Alter a control grade without changing the order of subsequent trials.
    lines[0] = JSON.stringify(first);
    lines[1] = JSON.stringify({ ...JSON.parse(lines[1]), accepted: true });
    fs.writeFileSync(log, lines.join('\n') + '\n');
    assert.equal(main(['report', log]).gradesVerified, false);
    assert.throws(() => main(['verify', log]), /grade mismatch/);
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

console.log('1..' + count);
