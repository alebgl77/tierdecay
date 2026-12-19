#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { checks, families, reference, task } = require('./fixtures');
const { consume, validEntry } = require('./study');

const runner = [
  "const inputs = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));",
  "const solve = require('./solution.cjs');",
  'process.stdout.write(JSON.stringify(inputs.map(input => solve(input))));'
].join('\n');

function grade(id, source) {
  const cases = checks(id);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pilot-v2-'));
  try {
    fs.writeFileSync(path.join(dir, 'solution.cjs'), source);
    // Keep expected outputs in the parent. Run only reviewed candidate code
    // inside an isolated machine. A child process is not a security sandbox.
    const child = spawnSync(process.execPath, ['-e', runner], {
      cwd: dir, timeout: 10000, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024, encoding: 'utf8',
      env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
      input: JSON.stringify(cases.map(([input]) => input))
    });
    if (child.error && !['ETIMEDOUT', 'ENOBUFS'].includes(child.error.code)) throw child.error;
    let values;
    try { if (child.status === 0) values = JSON.parse(child.stdout); } catch { /* malformed output fails grading */ }
    const matches = i => Array.isArray(values) && values[i] === cases[i][1];
    return { visible: matches(0), accepted: matches(0) && values.length === cases.length && cases.every((_, i) => matches(i)) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function validate() {
  const results = [];
  for (const prefix of Object.keys(families)) {
    for (let i = 1; i <= 6; i++) {
      const id = prefix + i;
      const before = grade(id, reference(id, true));
      const after = grade(id, reference(id));
      if (!before.visible || before.accepted || !after.accepted) throw new Error('grader failed for ' + id);
      results.push({ id, hiddenCases: checks(id).length - 1 });
    }
  }
  return { kind: 'fixture validation only', tasks: results, rejectedBaselines: results.length, acceptedReferences: results.length };
}

function brief(next) {
  const spec = task(next.id);
  if (next.arm === 'distill') {
    return [
      spec.objective, 'The following implementation passed acceptance.', next.context,
      'Write reusable reasoning for this class in entry.md. Include ordering, invariants and pitfalls.',
      'Use at most 15 non-empty lines. No code, copies of the task, tool output or future tasks.'
    ].join('\n\n');
  }
  return [
    spec.objective,
    'Use Node 18 or later and built-ins only. Change only solution.cjs. Do not log or read files. Run node example.cjs.',
    'Work only in this directory. Use no external services.',
    ...(next.context ? ['Prior solution notes', next.context] : [])
  ].join('\n\n');
}

function prepare(next, dir) {
  if (!next) throw new Error('study already complete');
  fs.mkdirSync(dir);
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), value, { flag: 'wx' });
  write('.tierdecay-run', next.run + '\n');
  write('BRIEF.md', brief(next));
  if (next.arm === 'distill') write('entry.md', '');
  else {
    const { visible, answer } = task(next.id);
    write('solution.cjs', "'use strict';\nmodule.exports = input => null;\n");
    write('example.cjs', "const solve = require('./solution.cjs');\nrequire('node:assert/strict').equal(solve(" +
      JSON.stringify(visible) + '), ' + answer + ');\n');
  }
  return { run: next.run, binding: ['high', 'distill'].includes(next.arm) ? 'high' : 'fast' };
}

function evaluate(next, source) {
  if (next.arm === 'distill') return validEntry(source);
  return grade(next.id, source).accepted;
}

function record(log, records, dir, receipt) {
  const { next } = consume(records, { partial: true, nextReceipt: receipt });
  if (!next) throw new Error('study already complete');
  if (fs.readFileSync(path.join(dir, '.tierdecay-run'), 'utf8') !== next.run + '\n') throw new Error('run directory mismatch');
  if (fs.readFileSync(path.join(dir, 'BRIEF.md'), 'utf8') !== brief(next)) throw new Error('brief mismatch');
  const source = fs.readFileSync(path.join(dir, next.arm === 'distill' ? 'entry.md' : 'solution.cjs'), 'utf8');
  const accepted = evaluate(next, source);
  const row = { source, receipt, accepted };
  const progress = consume([...records, row], { partial: true });
  fs.appendFileSync(log, JSON.stringify(row) + '\n', { mode: 0o600 });
  return { recorded: receipt.run, accepted, next: progress.next?.run || null };
}

function verify(records) {
  // Validate the entire schedule and receipts before executing any candidate.
  const report = consume(records);
  const prefix = [];
  for (const row of records) {
    const { next } = consume(prefix, { partial: true });
    if (!next || evaluate(next, row.source) !== row.accepted) throw new Error('grade mismatch at ' + row.receipt.run);
    prefix.push(row);
  }
  return { ...report, gradesVerified: true };
}

function main([command, ...args]) {
  const arity = new Map([['validate', 0], ['prepare', 2], ['record', 3], ['report', 1], ['verify', 1]]);
  if (arity.get(command) !== args.length) throw new Error(
    'usage: harness.js validate | prepare LOG NEW_DIR | record LOG DIR RECEIPT | report LOG | verify LOG');
  if (command === 'validate') return validate();
  const [log, dir, receiptFile] = args;
  const raw = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  if (raw && !raw.endsWith('\n')) throw new Error('truncated log');
  const records = raw ? raw.trimEnd().split(/\r?\n/).map(s => JSON.parse(s)) : [];
  if (command === 'prepare') return prepare(consume(records, { partial: true }).next, dir);
  if (command === 'record') return record(log, records, dir, JSON.parse(fs.readFileSync(receiptFile, 'utf8')));
  if (command === 'verify') return verify(records);
  return { ...consume(records), gradesVerified: false };
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { main, validate, grade, evaluate };
