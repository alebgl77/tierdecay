# Pilot v1

Real Opus and Sonnet executor runs on a controlled fixture repository, graded
by hidden acceptance tests. Read [`RESULTS.md`](RESULTS.md) first: scope,
numbers, and limitations.

| Path | Content |
|---|---|
| `sandbox/` | the *kvlite* fixture repository |
| `tasks.json`, `hidden/`, `reference.js` | 9 task briefs, hidden acceptance tests, reference solutions |
| `harness.js` | `validate`, `prepare`, `brief`, `grade`, `record`, `final` |
| `usage.js` | billed-usage aggregation from subagent transcripts |
| `analyze.js`, `accounting.js` | arm summaries, paired bootstrap contrasts, chronological replay, execution and distillation costs |
| `playbooks/` | the three entries distilled during the pilot, verbatim |
| `data/` | per-run results, distillation usage, probe feedback, summary, replay scenarios |
| `state/`, `pilot-v1.config.json` | captured entries and economic configuration for replay |

Run `node benchmarks/pilot-v1/analyze.js --check` from the repository root to
verify both generated files without writing them. Use `summary.json`'s
`accounting` section for strategy totals. The generic scenario file carries
execution costs only. Shuffling tasks can put a reuse before its prerequisite.
