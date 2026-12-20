# Cost calibration and observability

Use the full measured ledger to check a proposed policy and monitor actual
execution costs. Both commands read local files and write to stdout. They
never dispatch a task, change a policy or contact a monitoring service.

## Try the included fixture

Run these commands from the TierDecay checkout. The [example policy](../examples/observability/policy.json)
uses arbitrary units and a deliberately low cost cap to make the mismatch visible.

```bash
node bin/tierdecay.js calibrate --config examples/observability/policy.json \
  --ledger tests/fixtures/measured-ledger.md --playbook tests/fixtures/legacy-playbook.md
node bin/tierdecay.js metrics --format json --config examples/observability/policy.json \
  --ledger tests/fixtures/measured-ledger.md --playbook tests/fixtures/legacy-playbook.md
```

The three accepted tasks cost 6.2 units together. One cost 4 units against
a configured cap of 3. The proposal raises that bound to 4, leaves all other
settings unchanged and keeps both activation flags off. Two tasks ran at T1
and one ran at T2. Neither group has enough evidence to satisfy the configured
failure bound. This example tests accounting only.

## Review a calibration

1. Provide a complete policy with an explicit binding epoch, cost unit,
   operating bounds, penalties and risk limits. The blank installation
   template needs those values even for a disabled policy.
2. Record one outcome per execution in a [measured ledger](COLLECTION.md).
   Record a failed execution and its successful retry as separate rows.
   Include every attempt, verification and attributable playbook creation
   cost exactly once. Use consistent units within the epoch.
   Record incident loss separately. A change of unit requires a new epoch.
3. Run `tierdecay calibrate --config policy.json`. Inspect the observed
   peaks and the diff in `changes`. Check unusual entries against their
   source before accepting a revised bound.
4. Review the proposal separately. Keep the existing safety margins or
   raise them when the workload calls for more headroom. Rerun the
   collection and shadow checks before considering optimized routing.

The policy sets a floor for each of the four measurement bounds. The
proposed value is the larger of that floor and the maximum observed in
the selected epoch. The other policy inputs, including failure thresholds,
minimum sample count, confidence and penalties, stay under operator
control. The largest observation is a historical measurement. Future
tasks can exceed it. The proposal does not certify a statistical bound.

| Report field | Interpretation |
|---|---|
| `observations` and `skipped` | Measured rows used, legacy rows excluded and measurements from other epochs excluded |
| `observed` | Maximum resource cost, incident loss, failure count and escalation count across active measurements |
| `unknown` | Number of active rows whose outcomes are neither `pass` nor `fail` |
| `cells.blocked` | Exact class, risk and executed tier groups containing any unknown outcome. Their measurements still contribute to all four bounds. |
| `status: collect` | No fully classified group has reached the minimum sample count. The proposal is null. |
| `status: review` | At least one fully classified group meets the sample floor and counts toward `cells.sampled`. The proposed configuration is disabled. |
| `cells.withinFailureBound` | Number of sampled groups below risk 3 meeting the failure bound. Routing still requires class, quarantine and economic checks. |

Resolve unknown outcomes against the original verification results. Adding
more passing rows cannot unblock a group. No blocked group contributes to
`cells.sampled` or `cells.withinFailureBound`, even when another group
qualifies for review. The collection plan puts a required group on hold
until its outcomes are resolved. Optimized routing cannot qualify an
execution tier based on such a group. Legacy routing remains unchanged.

Both diagnostics retain above-cap measurements at their actual values.
The routing validator can reject the same ledger until its bounds or
source data are corrected. Structural errors such as duplicate IDs,
negative costs and contradictory pass records still fail validation.

## Read the metrics

Use `tierdecay metrics --config policy.json --format json` for the overall
totals and twelve groups by executed tier and risk. The default format is
Prometheus text exposition. Every series is a gauge over the current
ledger snapshot. Epoch changes and corrections can reduce the values.

| Measure | Accounting rule |
|---|---|
| Resource cost per accepted task | Sum of all recorded resource costs divided by the explicit pass count, including costs of rejected executions in the numerator |
| Acceptance ratio | Fraction of recorded executions that passed. The ledger does not group retries by task ID. |
| Fully loaded loss | Resource cost and incident loss plus the router's configured failure, risk and escalation terms |
| Failed attempts | Sum of the failure counts. The router charges the failure and risk penalties once per affected row. |
| Unknown outcomes | Labels outside the exact pair `pass` and `fail`. Affected ratios are null in JSON and absent in Prometheus. |
| Over-cap rows | Number of observations exceeding at least one configured bound. A row is counted once. |

No observations means no acceptance ratio. Zero accepted tasks means
no per-accepted cost or loss. An empty group still exports zero counts.
The ledger cannot reconstruct costs that were never recorded or infer
savings relative to another execution strategy.

## Connect Grafana

The [six-panel dashboard](../examples/observability/grafana.json) reads
Prometheus. It shows cost per accepted task, acceptance, workload by tier,
execution quality, loss components and data quality.

1. Use one ledger per scrape target and one cost unit per target. Publish
   the snapshot to an existing Prometheus textfile collector. This Linux
   example expects `TEXTFILE_DIR` to point to its writable directory and
   `tierdecay` to be on the path. Run it from the project root.

```bash
set -eu
tmp=$(mktemp "${TEXTFILE_DIR:?}/.tierdecay.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
tierdecay metrics --config policy.json > "$tmp"
chmod 0640 "$tmp"
mv -f -- "$tmp" "$TEXTFILE_DIR/tierdecay.prom"
```

2. Ensure the collector can read the group-owned snapshot. Refresh after
   ledger updates and monitor file age separately. A failed refresh leaves
   the last successful snapshot in place.
3. Import the JSON dashboard into Grafana and select the Prometheus data
   source for that collector. Check the target against `metrics --format json`.
   The panels divide summed costs by summed accepts per target so a small
   tier cannot distort the ratio through an unweighted mean.

Only the fixed labels `tier`, `risk` and exclusion `reason` appear in the
export. Cost units and epochs are intentionally excluded along with
repository paths, IDs, classes, model names, playbook text and free-form
outcomes. Keep diagnostic stderr separate from the metric file. Treat
aggregate costs and small groups as internal operational data.

Run `node tests/test-calibration-metrics.js` for fixture, validation, CLI
and dashboard metric-name checks. Live collector and dashboard provisioning
remain deployment checks.
