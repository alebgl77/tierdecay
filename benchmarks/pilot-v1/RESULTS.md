# Pilot v1 | Cost and acceptance on nine coding tasks

The fast model passed every task without an entry. Across nine tasks the
TierDecay replay cost **9.30% less than always frontier** and **38.02% more than
always fast** under warm-cache pricing. With the same sequence of models,
creating and using entries increased cost by **17.31%**. The fixture did
not demonstrate a permanent tier change or a production saving.

The 2026-10-01 pilot recorded 36 executor runs and three distillations in
one session. This correction uses those original records. An earlier report
described a 24.0% execution-only saving as including distillation. The three
distillations cost a further 0.236746 USD under warm-cache pricing.

## What the strategies cost

Each task has equal weight. Within a task, average all repetitions for the
selected arm before adding the task to the total. Charge the three
distillations once each to the strategy that creates the entries. Amounts
below are estimated USD across **all nine tasks**.

| Strategy or component | Warm cache | Raw |
|---|---:|---:|
| Always fast, no entries | 1.0615235 | 1.5872900 |
| Frontier first, then fast without entries | 1.2490165 | 2.1405920 |
| TierDecay execution | 1.2284200 | 2.1199940 |
| Three distillations | 0.2367460 | 0.4334200 |
| TierDecay replay including three entries | 1.4651660 | 2.5534140 |
| Always frontier | 1.6153340 | 2.7123260 |

Simply switching to the fast model after the first task in each class
provides a control for the cost of the entries. In the six reuse tasks,
the entries reduced execution costs by 0.0205965 USD in total under warm
pricing. That covered less than a tenth of their creation cost. Using raw
pricing, the replay saved **5.86%** against always frontier.

### How the replay works

The three classes start independently with empty ledgers and no entries.
The rubric scores each first task at 4 and routes it to T2. In this pilot
the native binding assigns Opus to both T2 and T3, so both use the same
measured outcome. After each successful first solve, the analysis loads
the entry distilled from that solve, carries its observation forward and
replays instances 2 and 3 in order with the entry quoted. Each such task
contributes one hit regardless of the number of repetitions.

The protocol made **six T1 probes and zero permanent tier changes**.
A risk-1 entry needs four consecutive successful probes to drop a tier.
Only two distinct reuses per class were available. The analysis does not
shuffle dependent tasks. In the earlier 20-order test with seed 7, 17 orders
placed at least one reuse ahead of the task that supplied its entry.

The generic `bench` input in [scenarios.jsonl](data/scenarios.jsonl)
models execution only. Its T1 outcome uses Sonnet alone for instance 1 and
Sonnet with the entry for instances 2 and 3. Consequently, its `staticT1`
mixes two different arms and omits the cost of creating entries. The
always-fast strategy above uses the measured `t1cold` runs for all nine tasks.
Use the [accounting totals](data/summary.json) for comparisons.

## Measured runs

The [executor records](data/results.jsonl) cover the following arms.
These means weight each run equally. Repeated tasks therefore carry more
weight here than in the strategy totals.

| Arm | Resolved model | Accepted | Warm USD per run, mean ± sd | Raw USD per run | API calls | Wall s |
|---|---|---:|---:|---:|---:|---:|
| `t3cold` | `claude-opus-5-5` | 9/9 | 0.1795 ± 0.0097 | 0.3014 | 6.78 | 34.3 |
| `t1cold` | `claude-sonnet-5-5` | 15/15 | 0.1167 ± 0.0120 | 0.1643 | 6.00 | 22.9 |
| `t1pb` | `claude-sonnet-5-5` with entry | 12/12 | 0.1113 ± 0.0125 | 0.1428 | 5.50 | 27.6 |

Each contrast below compares the means of paired task costs, with a
deterministic bootstrap over task IDs using 10,000 resamples. These
intervals describe the execution arms. They exclude distillation.

| Contrast | Tasks | Ratio | 95% interval | Lower in |
|---|---:|---:|---:|---:|
| Fast alone vs frontier | 9 | 0.657 | 0.626–0.694 | 9/9 |
| Fast with entry vs frontier | 6 | 0.633 | 0.581–0.685 | 6/6 |
| Fast with entry vs fast alone | 6 | 0.970 | 0.897–1.049 | 4/6 |
| Same comparison on API calls | 6 | 0.943 | 0.853–1.063 | 4/6 |

At the observed mean costs, the average distillation would pay for itself
after two reuses compared with continuing on Opus, or 23 reuses compared
with switching to Sonnet without an entry after the first solve. The latter
estimate extrapolates far beyond two reuses, and the interval for the
incremental cost ratio includes 1. There is no reliable break-even estimate
against switching alone.

The [probe feedback](data/probe-feedback.jsonl) includes 11 reports of an
inaccurate or inapplicable step, including two explicit `stale` verdicts.
For example, a migration that renames a field needs no new default, and
the documentation table described as alphabetical was already unsorted.
All 12 runs passed acceptance.

## Setup

- The *kvlite* Node.js fixture covers three recurring classes. The command
  tasks add delete, rename and count. The migrations add tags, trim values
  and rename a legacy field. The validator tasks add minLength, pattern
  and enum. Each instance includes reference solutions for earlier
  instances of its own class.
- Fresh general-purpose subagents received matching briefs except for the
  optional entry. Visible tests and hidden acceptance tests graded each
  run. Each task had one frontier run and one fast run without an entry.
  The six reuses had a second fast run without an entry and two fast runs
  with an entry.
- Opus wrote [one entry per class](playbooks/) using the first brief,
  accepted diff and report. [Distillation records](data/distill.jsonl)
  provide the separate costs. The original prompt requested provenance T3.
  The replay uses T2 to match the rubric and the shared Opus binding.
- [Pricing](usage.js) uses the recorded input, cache-write and cache-read
  counts with the pilot's September 2026 rates. Input/output prices per
  million tokens were USD 4/20 for Opus and 2/10 for Sonnet. Both models
  used USD 0.20 per million cached reads. Five-minute writes cost 1.25
  times the input rate. Warm pricing treats the first call's cache writes
  as cache reads to reduce sensitivity to the order of runs. The raw
  estimate across all 39 runs was approximately USD 7.32.

## Limitations

One author designed the fixture, tasks, reference solutions and tests.
There are just three classes and six to nine paired tasks per contrast.
The successful fast runs leave no cases where an entry could rescue a
failure. The study also lacks a native-router control, a production
workload, variation in effort settings and a long enough history to
measure permanent decay.

The transcripts captured output counts at stream start. The cost estimates
use visible content at roughly four characters per token and omit hidden
reasoning. The direction of bias between arms is unknown. The estimates
cover the recorded model calls. No separate orchestration, human review
or infrastructure costs were measured.

## Reproduce

From the repository root, verify the grader, generated data and accounting.
These commands require no model calls.

```bash
node benchmarks/pilot-v1/harness.js validate
node benchmarks/pilot-v1/analyze.js --check
node tests/test-pilot-accounting.js
```

Running `analyze.js` without `--check` regenerates the summary and scenario
file. For a new experiment, keep a separate copy of the fixture and its
records. The harness supports `prepare TASK DIR`, `brief TASK DIR
[playbooks/X.md]`, `grade TASK DIR` and `record RUN_ID DIR TRANSCRIPT
DURATION_MS TOOL_USES`. See [the distillation prompt](distill-prompt.example.md).
