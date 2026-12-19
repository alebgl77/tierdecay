# Verify a downstream trial

The 1.0 milestone needs evidence from an independent project. The project
tests and pilot fixtures demonstrate compatibility in this checkout only.
No independent deployment is verified by those tests.

## Run a read-only trial

Pin the TierDecay revision and the revision of the project being evaluated.
Use Node 18 or newer. From a TierDecay checkout, run the
[contract checks](CONTRACTS.md) and try the bundled example.

```bash
node tests/test-contracts.js
node bin/tierdecay.js doctor --ledger tests/fixtures/measured-ledger.md \
  --playbook tests/fixtures/legacy-playbook.md --config benchmarks/synthetic-v1.config.json
node bin/tierdecay.js route --policy shadow --request tests/fixtures/golden-request.json \
  --ledger tests/fixtures/measured-ledger.md --playbook tests/fixtures/legacy-playbook.md \
  --config benchmarks/synthetic-v1.config.json
```

Expect warnings about the sample state and a decision with `effective`
equal to `legacy`. Keep this synthetic run separate from downstream counts.

For an installed project, follow the [collection guide](COLLECTION.md) to
choose one state pair and configure the binding epoch. Set `PROJECT` to
its absolute path and create a real [request](../core/schemas/request.schema.json)
in that project. Adapt these paths to its actual layout.

```bash
node bin/tierdecay.js doctor --root "$PROJECT" --ledger .tierdecay/measured.md \
  --playbook .tierdecay/playbook.md --config .tierdecay/router-config.json
node bin/tierdecay.js route --root "$PROJECT" --policy shadow --request "$PROJECT/request.json" \
  --ledger .tierdecay/measured.md --playbook .tierdecay/playbook.md \
  --config .tierdecay/router-config.json
```

Review any warning before use. The CLI makes a recommendation. Your
existing runner executes the task and records its actual tier and test
result. Keep that runner in control throughout the shadow trial.

## What counts as evidence

Use the [downstream trial form](../.github/ISSUE_TEMPLATE/adoption.yml)
when the project owner authorizes public disclosure. Record the time window,
version, policy, verification command and outcome. Count unique tasks and
executions separately. Include failures, retries and unverified outcomes.
Omit costs unless the unit, full calculation and comparator are available.
Never upload raw ledgers, customer identifiers, source code, prompts or bills.

For each claim, reviewers should link the public report and the downstream
revision or CI run, reproduce the relevant check and record the result.
Distinguish installation, shadow evaluation and live routing. A passing
`doctor` check proves state validation only. Count a project as using
routing when a downstream maintainer confirms real executions and a reviewer
can verify the link between the decision, executed tier and acceptance test.
Count each independent project once. Keep unverifiable reports separate.
Stars, forks, catalog entries and mentions do not meet that criterion.
