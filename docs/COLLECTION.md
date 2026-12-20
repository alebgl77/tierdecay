# Collect evidence before enabling optimization

The optimizer can stay at T3 indefinitely on a new project. Even 100
successful T3 tasks give it no observations of T2. The `collect` command
shows which execution tiers lack evidence. It reads local state and
suggests a supervised evaluation. It never calls a model, writes a row or
changes the routing policy.

## Try it locally

From the TierDecay checkout, use the bundled synthetic configuration to
inspect a risk-1 request. The legacy fixture has no measured rows.

```bash
node bin/tierdecay.js collect --request tests/fixtures/golden-request.json \
  --ledger tests/fixtures/legacy-ledger.md --playbook tests/fixtures/legacy-playbook.md \
  --config benchmarks/synthetic-v1.config.json
```

The entry came from T2 and the proposed trial is T1. In this example the
planner reports 20 successful observations needed at **each** tier with zero
failures. T3 is visible for context. The test configuration has synthetic
costs and thresholds. Calibrate your own before drawing economic conclusions.

## Start a real collection

1. Choose one ledger and its corresponding playbook. If the ledger is
   already measured, keep using that file and skip initialization.
   For a portable installation with a seven-column legacy ledger, create a
   new file in the existing directory.

   ```bash
   tierdecay init-measured --ledger .tierdecay/ledger.md --out .tierdecay/measured.md
   ```

   This copies explicit PRIORS and leaves the original file and its history
   untouched. The new LOG starts empty. No cost, risk or epoch can be inferred
   from a legacy row. Omit `--ledger` to create a blank measured ledger.
   Existing destinations are refused. The command does not switch clients
   to the new file. Use the same explicit pair throughout the trial and
   configure all clients consistently before adopting the measured state.
   For a native installation use its actual ledger and playbook paths.

2. Select an enabled, calibrated configuration and a representative,
   recurring request with a matching binding epoch. Use your own repository's
   [request format](../core/schemas/request.schema.json). Name the live
   entry in the request and quote it in the brief when assessing a descent.
   Without a referenced entry the router cannot propose a playbook probe.

   ```bash
   tierdecay collect --request request.json --ledger .tierdecay/measured.md \
     --playbook .tierdecay/playbook.md --config .tierdecay/router-config.json
   tierdecay route --policy shadow --request request.json --ledger .tierdecay/measured.md \
     --playbook .tierdecay/playbook.md --config .tierdecay/router-config.json
   ```

3. Keep the existing policy in control. Shadow calculates a second decision
   but never executes the alternative. If an incumbent T3 and a candidate T2
   are missing evidence, evaluate independent copies of the same approved
   non-critical tasks in isolated environments. Keep class, risk, epoch,
   starting state, acceptance tests and accounting units fixed. Record
   the real outcome of each execution, including failed attempts. Do not
   deploy trial output. Stop on failure and quarantine a referenced entry
   before reusing it. Respect sticky floors and recertification. Above
   `maxProbeRisk`, keep lower-tier evaluation offline.

4. After verification, capture one [observation](../core/schemas/observation.schema.json)
   per real execution. Use unique IDs, actual charges in the configured
   unit, observed failures, escalations and incident losses. If a T2
   recommendation ran at T3, the row counts towards T3 only. A recommendation
   alone contributes no evidence. With the verified result in `result.json`,
   have the orchestrator append it and recheck coverage.

   ```bash
   tierdecay observe --observation result.json --append .tierdecay/measured.md
   tierdecay doctor --ledger .tierdecay/measured.md --playbook .tierdecay/playbook.md
   tierdecay collect --request request.json --ledger .tierdecay/measured.md \
     --playbook .tierdecay/playbook.md --config .tierdecay/router-config.json
   ```

5. Review the actual shadow recommendations, acceptance rate and complete
   cost including retries and playbook creation. A covered pair can still
   be uneconomic. Activation of `--policy optimize` remains explicit.

## Read the report

Without `--request`, the inventory covers known playbook classes and
measured cells in the active epoch. Use a request to check a new class,
criticality, horizon and the exact playbook reference.

| Field | Meaning |
|---|---|
| `thresholds` | Smallest eligible sample sizes with zero failed rows, indexed by risk 0 to 3. Risk 3 and unattainable targets are `null`. |
| `cells` | Counts per exact class, risk, epoch and executed tier. A row with multiple retries contributes at most one failed task. |
| `additionalPasses` | Optimistic shortfall if every additional task passes. Recompute after each real result. |
| `safe` | Meets the statistical sample and failure-bound criteria. Independent class and request guards still apply. |
| `unknown` | Outcomes without a verified `pass` or `fail`. A required cell with any such row places collection on hold until the record can be reconciled. |
| `plans[].steps` | Coverage gaps for the incumbent and, when permitted, the adjacent lower tier. A blocked request has no collection steps. |
| `summary.ready` | All required cells in scope meet the sample and failure-bound criteria, with at least one target and no blocked groups. This does not activate a policy. |

Coverage is an advisory target for both tiers. A positive value of information
cannot override the configured sample minimum or the failure ceiling for
a lower tier in `optimize`. The protocol in shadow mode still follows the
legacy decision.

With the pilot configuration, `minSamples` is three, but the upper
confidence bound on failures requires 11, 18 and 69 consecutive successes
from empty cells for risks 0, 1 and 2. Existing failure rows remain in the
denominator and the numerator. Do not discard them to reach the threshold.

## Keep the evidence, limit the view

```bash
tierdecay history --ledger .tierdecay/measured.md --limit 20
```

`history` displays the newest 1 to 50 rows in LOG insertion order and
reports the total count. It defaults to 50. The measured file retains all
observations, including previous epochs. The router filters this complete
record by class, risk, epoch and actual tier. Never replace the measured
ledger with the short view.
