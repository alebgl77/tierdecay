# Pilot v2 · Does a playbook repay its cost?

**Status — fixture validated, no measured campaign yet.** The harness tests whether
a cheaper executor can complete tasks it previously failed when given an entry
distilled from the first accepted solution. A model must actually fail cold for
this experiment to establish a rescue.

## What runs

Two read-only dashboard classes each have six ordered tasks at risk 1.

| Class | Hidden checks per task | Typical failure |
|---|---:|---|
| `summarize-trace-windows` (W1-W6) | 30 | Counting a superseded span or breaking a continuous interval when ownership changes |
| `summarize-retry-forest` (R1-R6) | 13 | Discarding an out-of-order child, counting an orphan, or overflowing the stack on a deep chain |

Each task starts in a fresh directory. Only the playbook arm sees prior notes.
The candidate must compute a different metric on each task. The first accepted
high-tier solution is the sole source for the class's entry, written on task
one or skipped entirely if that solution fails. No future task or grade enters
the distillation prompt.

From the repository root, verify the grader and the accounting offline.

```bash
node benchmarks/pilot-v2/harness.js validate
node tests/test-pilot-v2.js
```

All 12 intentionally flawed implementations pass their visible example and
fail hidden cases. All 12 references pass. The 258 hidden checks test the
grader. The test suite also exercises a complete campaign using synthetic bills.
Neither result estimates model performance or savings.

## Collect a campaign

Use an isolated, disposable environment with no secrets or outbound access
for grading. **The commands `record` and `verify` execute candidate code.**
Review that code first. The grader removes inherited credentials from the
child environment and enforces a timeout. It has no filesystem or network sandbox.
Keep the ledger, provider receipts and harness outside every executor's view.

1. Pin two distinct model/effort bindings. For this two-binding experiment,
   T2 and T3 share the high binding, which also writes the entry. T1 uses the
   fast binding. Keep client settings, verification budget and pricing fixed.
2. Run `prepare` on a new directory. Its output identifies the run and binding.
   Give a fresh executor only that directory and the instruction to complete
   its `BRIEF.md`. A regular attempt writes `solution.cjs`. Distillation writes
   `entry.md`. Keep the `.tierdecay-run` marker intact. The harness uses it
   to reject a reused directory even when two briefs are identical.
   Never show the agent a hidden grade or a sibling directory.
3. Save a receipt outside the directory, then run `record` once. Record failed
   attempts too. Use one writer, never run two arms in parallel, and leave the
   recorded solutions intact for verification.
4. Repeat with a new directory and receipt until `next` is null. A successful
   uninterrupted sequence requires 36 calls to executors or distillers.
   A quarantine shortens the sequence.

```bash
pilot=benchmarks/pilot-v2/harness.js
node "$pilot" prepare ../campaign.jsonl ../attempt-01
# Run the indicated executor and save its actual receipt.
node "$pilot" record ../campaign.jsonl ../attempt-01 ../receipt-01.json
node "$pilot" prepare ../campaign.jsonl ../attempt-02
# Continue until complete, then regrade all candidates.
node "$pilot" verify ../campaign.jsonl
# Read recorded grades without running candidate code.
node "$pilot" report ../campaign.jsonl
```

The receipt file is a JSON object with exactly these eight fields.

| Field | Requirement |
|---|---|
| `run` | Exact run identifier printed by `prepare`, starting with `W1-high` |
| `receiptId` | Unique identifier linking the run to the original billing record |
| `model`, `effort` | Resolved model version and effort token, stable within each binding |
| `startedAt`, `endedAt` | UTC ISO timestamps with milliseconds, strictly positive duration and no overlap |
| `billedMicroUsd` | Positive integer, total billed model charges for this run, including cached tokens and all turns |
| `extraMicroUsd` | Nonnegative integer, other measured costs such as grading and orchestration, excluding charges already billed |

One USD is 1,000,000 micro-USD. Use a single declared accounting method. Keep the
underlying bills for independent review. The harness validates consistency and
recomputes grades, but cannot authenticate billing data. A partial campaign,
missing expense, duplicate receipt, binding change or chronology violation
prevents a complete report. The read-only `report` trusts the logged grades
and returns `gradesVerified: false`. Use `verify` before citing results. It
checks the complete record sequence first, then regrades every candidate
and returns `gradesVerified: true` only if all grades agree.

## How to read the report

The scheduler calls the repository's `legacy` router and uses its risk threshold.
A valid entry starts at T2. Four successful T1 probes earn a downgrade, which
allows an exploitation attempt on task six. Any failed probe quarantines the
entry. The next task runs at T3. The first failed high-tier attempt or an invalid
entry leaves the class without a playbook for this campaign. Entry validation
checks only that there are 1–15 nonempty lines. Review content separately.

The arm order rotates within each task. Cost comparisons are chronological
simulations over the measured outcomes. The same receipt can support multiple
comparators, but each policy pays only for its own attempts.

| Strategy | What is charged |
|---|---|
| `high`, `fast` | One independent attempt per task with the specified binding |
| `sameRouteNoEntry` | The protocol's chosen tier on each task, replayed with the unassisted outcome. This isolates the contribution of the entry on that sequence |
| `protocol` | Chosen execution plus entry creation once per class when attempted, including invalid entries |
| `fastThenHigh`, `protocolThenHigh` | Add one independent high-tier attempt after each failed fast attempt, charging both runs. No failed diff enters the fallback prompt |

Each summary includes the total divided by accepted tasks, returning null when
none succeeded. The primary comparison requires a strictly lower total bill
without losing any task accepted by the control. The retry comparison pairs
the two retry strategies. `meetsPilotRule` requires all four comparisons to
pass in **both classes**, at least one cold failure rescued in each class and
an accepted post-downgrade execution in each. The report lists each lost and
rescued task so reviewers can reject a small apparent win.

This is a screening experiment with two controlled classes and one measured
attempt per arm and task. Even a positive outcome needs replication on new
classes, with independent repetitions and real repository workloads. Publish
negative results and preserve the original order. No claim about native model
routers, production incidents or widespread adoption follows from this pilot.
