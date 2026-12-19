'use strict';

// Each task starts cold. No reference implementation or hidden input is copied
// to the candidate directory. The oracle uses small discrete timelines. The
// runner multiplies timestamps by up to 10^7 to expose per-tick solutions.
const families = {
  W: {
    name: 'summarize-trace-windows',
    problem: [
      'Implement a dashboard metric in solution.cjs. Export one synchronous function solve(input) via module.exports.',
      'Input is {end, rows}. Each row is [spanId, revision, start, stop]. Timestamps are integer ticks.',
      'A later revision fully replaces the previous row for the same ID. Input is unordered. Equal revisions are identical.',
      'Use half-open intervals [start,stop), clipped to [0,end). Ignore empty or reversed intervals after resolving revisions.',
      'Count distinct active spans. Adjacent runs with the same predicate form one continuous run, even across a span change.',
      'Expect end up to 1,000,000,000 and up to 10,000 rows. Do not iterate over time ticks.'
    ],
    metrics: [
      'Return the total duration with at least one active span.',
      'Return the total duration with at least two active spans.',
      'Return the longest continuous idle duration, including leading and trailing gaps.',
      'Return the first tick of maximum concurrency, or -1 when no span is active.',
      'Return the longest continuous duration with exactly one active span.',
      'Return the number of separate busy runs (one or more active spans).'
    ],
    visible: { end: 9, rows: [['a', 1, 0, 3], ['b', 1, 2, 5], ['c', 1, 7, 9]] },
    answers: [7, 1, 2, 2, 2, 2]
  },
  R: {
    name: 'summarize-retry-forest',
    problem: [
      'Implement a read-only retry dashboard metric in solution.cjs. Export a synchronous solve(rows) via module.exports.',
      'Each row is [id, revision, parentId, state, units]. IDs are strings, a null parent denotes a root.',
      'Keep the highest revision per id. Tied revisions are identical. Delivery can be out of order or duplicated.',
      'A node is valid only if following parents reaches a root. Exclude missing-parent chains and cycles including descendants.',
      'Each valid root defines a job containing its entire tree, including forks. Only leaves decide a job outcome.',
      'A success leaf wins over every other outcome. Otherwise a pending leaf wins over failed leaves. States are ok, pending, fail.',
      'Job cost sums units of all its valid nodes, including internal attempts. Root depth is zero. Expect up to 30,000 rows.'
    ],
    metrics: [
      'Return total job cost of successful jobs.',
      'Return total job cost of failed jobs.',
      'Return the largest cost among pending jobs, or 0 if none.',
      'Return the maximum depth of a successful leaf, or -1 if none.',
      'Return the number of successful jobs that also have a failed leaf.',
      'Return total units on valid internal nodes belonging to jobs with multiple leaves.'
    ],
    visible: [['a', 1, null, 'fail', 3], ['b', 1, 'a', 'ok', 4], ['c', 1, 'a', 'fail', 5],
      ['d', 1, null, 'pending', 9], ['e', 1, null, 'fail', 8]],
    answers: [12, 8, 9, 1, 1, 3]
  }
};

function task(id) {
  if (!/^[WR][1-6]$/.test(id)) throw new Error('invalid task');
  const family = families[id[0]];
  const i = Number(id[1]) - 1;
  return { name: family.name, objective: [...family.problem, family.metrics[i]].join('\n'),
    visible: family.visible, answer: family.answers[i] };
}

// Reference candidates use an endpoint sweep and iterative parent resolution.
function windows({ end, rows }, metric, firstOnly) {
  const best = new Map(), events = new Map([[0, 0], [end, 0]]);
  for (const row of rows) {
    if (!best.has(row[0]) || (!firstOnly && row[1] > best.get(row[0])[1])) best.set(row[0], row);
  }
  for (const [, , start, stop] of best.values()) {
    const a = Math.max(0, start), b = Math.min(end, stop);
    if (b <= a) continue;
    events.set(a, (events.get(a) || 0) + 1);
    events.set(b, (events.get(b) || 0) - 1);
  }
  let count = 0, busy = 0, overlap = 0, idle = 0, solo = 0, maxIdle = 0, maxSolo = 0;
  let previous = 0, peak = 0, peakAt = -1, runs = 0;
  for (const [at, delta] of [...events].sort((a, b) => a[0] - b[0])) {
    const duration = at - previous;
    if (count) busy += duration;
    if (count > 1) overlap += duration;
    idle = count === 0 ? idle + duration : 0;
    solo = count === 1 ? solo + duration : 0;
    maxIdle = Math.max(maxIdle, idle);
    maxSolo = Math.max(maxSolo, solo);
    if (!count && delta > 0) runs++;
    count += delta;
    if (count > peak) { peak = count; peakAt = at; }
    previous = at;
  }
  return [busy, overlap, maxIdle, peakAt, maxSolo, runs][metric];
}

function retries(rows, metric, firstOnly) {
  const nodes = new Map(), resolved = new Map(), jobs = new Map();
  for (const row of rows) {
    if (firstOnly && row[2] !== null && !nodes.has(row[2])) continue;
    if (!nodes.has(row[0]) || (!firstOnly && row[1] > nodes.get(row[0])[1])) nodes.set(row[0], row);
  }
  const parents = new Set([...nodes.values()].map(row => row[2]));
  for (const id of nodes.keys()) {
    let cursor = id;
    const visited = new Set(), path = [];
    while (cursor !== null && nodes.has(cursor) && !resolved.has(cursor) && !visited.has(cursor)) {
      visited.add(cursor);
      path.push(cursor);
      cursor = nodes.get(cursor)[2];
    }
    let info = cursor === null ? { root: path[path.length - 1], depth: -1 } : resolved.get(cursor);
    for (const node of path.reverse()) {
      if (info) info = { root: info.root, depth: info.depth + 1 };
      resolved.set(node, info);
    }
    const position = resolved.get(id);
    if (!position) continue;
    const { root, depth } = position;
    if (!jobs.has(root)) jobs.set(root, { cost: 0, internal: 0, leaves: 0, states: new Set(), deepest: -1 });
    const job = jobs.get(root);
    const [, , , state, units] = nodes.get(id);
    job.cost += units;
    if (parents.has(id)) job.internal += units;
    else {
      job.leaves++;
      job.states.add(state);
      if (state === 'ok') job.deepest = Math.max(job.deepest, depth);
    }
  }
  const scores = [0, 0, 0, -1, 0, 0];
  for (const job of jobs.values()) {
    if (job.states.has('ok')) scores[0] += job.cost;
    else if (job.states.has('pending')) scores[2] = Math.max(scores[2], job.cost);
    else scores[1] += job.cost;
    scores[3] = Math.max(scores[3], job.deepest);
    if (job.states.has('ok') && job.states.has('fail')) scores[4]++;
    if (job.leaves > 1) scores[5] += job.internal;
  }
  return scores[metric];
}

function reference(id, firstOnly = false) {
  task(id);
  const solver = id[0] === 'W' ? windows : retries;
  return solver.toString() + '\nmodule.exports = input => ' + solver.name + '(input, ' + (Number(id[1]) - 1) + ', ' + firstOnly + ');\n';
}

function hiddenWindows() {
  const cases = [];
  for (const scale of [1, 10000000]) {
    const rows = [
      ['x', 2, -2, 5], ['x', 1, 4, 17], ['y', 2, 3, 5], ['z', 1, 5, 6],
      ['old', 2, 7, 7], ['old', 1, 0, 18], ['q', 1, 6, 8], ['x', 2, -2, 5],
      ['end', 2, 13, 30], ['rev', 1, 8, 3], ['before', 1, -3, 0]
    ];
    const scaled = rows.map(([id, v, a, b]) => [id, v, a * scale, b * scale]);
    const scores = [13 * scale, 2 * scale, 5 * scale, 3 * scale, 5 * scale, 2];
    cases.push([{ end: 18 * scale, rows: scaled }, scores], [{ end: 18 * scale, rows: [...scaled].reverse() }, scores]);
  }
  cases.push([{ end: 8, rows: [] }, [0, 0, 8, -1, 0, 0]]);
  cases.push([{ end: 14, rows: [
    ['a', 1, 0, 2], ['b', 1, 5, 6], ['c', 1, 8, 10], ['d', 1, 11, 14]
  ] }, [8, 0, 3, 0, 3, 4]]);
  // An independent small-input oracle checks every tick.
  for (let n = 1; n <= 24; n++) {
    const end = 19;
    const rows = Array.from({ length: 14 }, (_, i) =>
      ['s' + (i % 9), Math.floor(i / 9), (i * n + 4) % 23 - 3, (i * 13 + n) % 26]);
    const winners = rows.filter(r => !rows.some(s => s[0] === r[0] && s[1] > r[1]));
    const counts = Array.from({ length: end }, (_, t) => winners.filter(r => r[2] <= t && t < r[3]).length);
    const peak = Math.max(...counts);
    const longest = value => Math.max(...counts.map(c => c === value ? 'x' : ' ').join('').split(' ').map(s => s.length));
    cases.push([{ end, rows }, [counts.filter(Boolean).length, counts.filter(c => c > 1).length,
      longest(0), peak ? counts.indexOf(peak) : -1, longest(1), counts.filter((c, i) => c && !counts[i - 1]).length]]);
  }
  return cases;
}

function hiddenRetries() {
  const cases = [[[], [0, 0, 0, -1, 0, 0]]];
  // Generate trees with known outcomes and costs, then disturb delivery order.
  for (const n of [1, 2, 5, 100, 16000]) {
    const chain = Array.from({ length: n }, (_, i) => ['s' + i, 2, i ? 's' + (i - 1) : null, 'fail', 2]);
    const rows = [...chain, ['win', 1, 's0', 'fail', 100], ['win', 2, 's' + (n - 1), 'ok', 3],
      ['loss', 1, 's0', 'fail', 4], ['wait', 1, 's0', 'pending', 1], ['loss', 1, 's0', 'fail', 4],
      ['p', 1, null, 'ok', 7], ['a', 1, 'p', 'pending', 6], ['b', 2, 'p', 'fail', 2],
      ['c', 1, null, 'pending', 8], ['d', 1, null, 'pending', 5], ['e', 1, 'd', 'fail', 1],
      ['f', 1, 'g', 'ok', 35], ['g', 1, 'f', 'fail', 22], ['h', 1, 'f', 'pending', 99],
      ['m', 1, 'missing', 'fail', 12], ['j', 1, 'm', 'ok', 44], ['k', 1, 'k', 'fail', 13]];
    const scores = [2 * n + 8, 6, 15, n, 1, 2 * n + 7];
    cases.push([rows, scores], [[...rows].reverse(), scores]);
  }
  cases.push([[['p', 1, null, 'fail', 5], ['q', 2, null, 'ok', 4], ['q', 1, 'p', 'fail', 2]],
    [4, 5, 0, 0, 0, 0]]);
  cases.push([[
    ['a', 1, null, 'pending', 2], ['b', 1, 'a', 'ok', 3], ['c', 1, 'a', 'fail', 4],
    ['x', 1, null, 'ok', 5], ['y', 1, 'x', 'fail', 6], ['z', 1, 'x', 'ok', 7]
  ], [27, 0, 0, 1, 2, 7]]);
  return cases;
}

function checks(id) {
  const { visible, answer } = task(id);
  const cases = id[0] === 'W' ? hiddenWindows() : hiddenRetries();
  return [[visible, answer], ...cases.map(([input, scores]) => [input, scores[Number(id[1]) - 1]])];
}

module.exports = { families, task, reference, checks };
