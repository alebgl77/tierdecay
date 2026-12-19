# Compatibility checks for schema version 1

Schema version 1 identifies a wire format. These checks are preparation for a
future 1.0 release. They establish neither full compatibility across clients
nor external adoption. See [how to verify a downstream trial](ADOPTION.md).

Run `node tests/test-contracts.js` from the checkout with Node 18 or later.
It starts the real CLI and an MCP server over stdio. It uses only bundled
fixtures, makes no model calls and writes no project state.

| Interface | Contract | Example |
|---|---|---|
| `route --request FILE` | [Request](../core/schemas/request.schema.json) in, [decision](../core/schemas/decision.schema.json) out | [Input](../tests/fixtures/golden-request.json) and [shadow output](../tests/fixtures/golden-shadow-route.json) |
| `observe --observation FILE` | [Observation](../core/schemas/observation.schema.json) in, one Markdown row out without `--append` | [Measured observation](../tests/contracts/observation.json) |
| `replay --scenario FILE` | One [scenario](../core/schemas/scenario.schema.json) per line, one [replay report](../core/schemas/replay.schema.json) out | [Synthetic input](../benchmarks/synthetic-v1.jsonl) and [report](../tests/fixtures/golden-shadow-replay.json) |
| `status` and `export --format json` | CLI JSON equals MCP `structuredContent` for the same state and epoch | [Executable checks](../tests/test-contracts.js) |

## What consumers can rely on

- Read `effective` for dispatch. In shadow mode it equals `legacy`. In optimize
  mode it equals `recommended`. Accept additional output fields. Reject
  unknown schema versions and unsupported execution tiers before dispatch.
- The request's risk equals its rubric risk. Replay requires outcomes for
  exactly T1, T2 and T3. Absent outcomes exit with code 4. Malformed input
  exits with code 2. CLI input errors go to stderr with empty stdout.
- Measured rows preserve predicted and executed tiers separately. Use the
  em dash (U+2014) for a missing playbook ID. Calendar dates are validated.
  A custom outcome can contain spaces but cannot span lines or table cells.

## Validation scope

Resolve references from the local schema directory using the declared
`$id` values. For independent validation use JSON Schema Draft 2020-12 with
date format assertions enabled. The [test helper](../tests/contracts/schema-check.js)
checks the subset of schema keywords used by these fixtures. It does not
replace a general validator. Active cost limits, uniqueness across records,
playbook membership and epoch matching remain runtime checks.

Before release, rerun these examples on each supported operating system and
test upgrades with retained ledgers from independent consumers. Keep the
reference outputs under review. A breaking change to required fields, their
meaning or types needs a new schema version and a documented migration.
