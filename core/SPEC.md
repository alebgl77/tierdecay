# TierDecay — Core Specification (tool-agnostic)

If routing state exists in both `.claude/` and `.tierdecay/`, pause until
one ledger and playbook pair is selected. Check both for quarantines and
floors. A shared `MODELS.md` or router config alone is not a second history.

Every adapter implements this spec. Vocabulary: **orchestrator** (highest
tier, plans/routes/verifies), **executors** (do the work), **ledger** and
**playbook** (the two state files). Default paths for non-native adapters:
`.tierdecay/ledger.md` and `.tierdecay/playbook.md`.

## 1. Tiers

| Tier | Role | Bind to |
|---|---|---|
| T3 | Planning, architecture, novel algorithms, review of critical diffs | Your frontier model |
| T2 | Complex execution: refactors, concurrency, migrations, perf | Your strong workhorse |
| T1 | Standard execution: specced features, tests, docs, mechanical edits | Your fast/cheap model |
| T0 | Read-only recon: files, symbols, conventions, risks | Your fast workhorse at low effort |

Tiers are roles; they are never named after a model version in this spec or in
any adapter. Bind them through your provider's **latest-tracking alias** where
one exists, so a new model release requires no edit. A binding is **(alias,
effort)** where the client exposes effort: two tiers may share a model and
differ by effort. The concrete bindings — and the rule for when to pin an exact
ID instead — live in one file: `MODELS.md` (installed alongside this spec as
`.tierdecay/MODELS.md`). The set of bindings in force is the **binding epoch**;
changing any model or effort starts a new epoch.

## 2. Protocol (every non-trivial request)

1. **RECON** — T0 maps the terrain (recon report ≤400 words); the orchestrator
   never explores raw.
2. **PLAN** — decompose into tasks. Route each task, in this order:
   - critical work or risk 3 in the request or live class → **T3** even
     without an entry ID. Conflicting explicit risks also hold at T3.
   - class has any **QUARANTINE** entry → **T3**, revise before reuse;
   - class has a live **playbook** entry whose `epoch:` differs from the
     current binding epoch → **RECERTIFY**: run at the entry's provenance tier,
     entry quoted. Without the entry ID hold at T3. A verified pass with
     the entry adopts the new epoch with hits reset to 0;
   - class has a live **playbook** entry (not quarantined, floor not reached)
     → **PROBE** one tier below the entry's provenance, entry quoted in the
     brief. **A live entry outranks PRIORS** so decay keeps iterating;
   - else class in ledger **PRIORS** (≥3 rows) → empirical default tier, skip
     scoring;
   - otherwise → score the rubric (§3).
3. **DISPATCH** — every task gets a self-contained brief:
   `OBJECTIVE / CONTEXT / FILES / CONSTRAINTS / ACCEPTANCE / REPORT`.
   No dispatch without acceptance criteria.
4. **VERIFY** — check the diff against acceptance; run tests. Diffs touching
   security, auth, money, migrations, or public contracts → T3 review
   (verdict: APPROVE / APPROVE-WITH-NITS / BLOCK + minimal fix).
5. **ESCALATE** — 2 failures at a tier ⇒ one tier up, failure reports
   attached verbatim. Symmetric de-escalation for overspecified tasks.
6. **DISTILL** — close every task with one ledger row. After a T2/T3 success
   on a recurring class, write a ≤15-line playbook entry.

## 3. Rubric (cold-start prior only)

Score four axes, sum:

| Axis | 0 | 1 | 2 | 3 |
|---|---|---|---|---|
| Spec ambiguity | fully specified | minor gaps | needs design decisions | — |
| Reasoning depth | mechanical | standard logic | multi-constraint | novel / proof-like |
| Blast radius | 1 file | 2–5 files | >5 or core module | — |
| Risk surface | cosmetic | user-visible bug | data/perf/concurrency | security, money, irreversible |

**0–3 → T1 · 4–6 → T2 · ≥7 or any axis scores 3 → T3** (T3 specs, T2
implements, T3 reviews). Only reasoning and risk can score 3; ambiguity and
blast radius stop at 2. Test coverage does not override this calculation.
Mark critical work explicitly so the T3 safety gate runs before learned routes.

## 4. Tier decay

- **Class signature**: 2–4 hyphenated tokens, `verb-object-surface`. Reuse
  existing signatures before minting new ones.
- **Ledger row** (every task): `date | class | predicted | executed | outcome
  | esc | playbook`. Use `history` for the latest 50 rows and retain the full
  measured log on disk. A deliberately migrated measured
  ledger adds all of `obs_id | resource_cost | failures | incident_loss | risk
  | epoch`; never mix partial measured rows into either layout. At ≥3 rows a class enters PRIORS;
  the posterior overrides the rubric in both directions (2 escalations raise a
  default). One **escalation** = 2 failed acceptance runs at a tier ⇒ retry one
  tier up, both failure reports attached verbatim (§2 step 5).
- **Distill** only plausibly-recurring classes. Distill decisions —
  invariants, ordering, the trap — never diffs, secrets, or volatile values.
  Each entry records `risk:` (the class's rubric risk, 0–3) and `epoch:` (the
  binding epoch its hits were earned under). An entry pays for itself only
  where the lower tier fails or struggles without it; when the lower tier
  already passes cold, the saving comes from routing alone
  (`benchmarks/pilot-v1/RESULTS.md`).
- **Probe**: next occurrence runs one tier below provenance, entry quoted in
  the brief. Pass → hits+1. **Downgrade is confidence-gated**: the entry needs
  **3 / 4 / 5 hits for risk 0 / 1 / 2** (risk-3 classes never decay; an entry
  without `risk:` counts as risk 2). With quarantine on any failure the
  evidence is always k passes in k probes, and k is the smallest count whose
  one-sided 80% Clopper–Pearson lower bound on the pass rate, `0.2^(1/k)`,
  reaches 0.5 / 0.6 / 0.7. At the threshold, **rewrite the entry's provenance
  to the new lower tier** — counter resets, decay iterates (T3→T2→T1) until the
  entry's provenance reaches T1 (the execution floor). Fail → entry
  quarantined, failed tier becomes a **sticky floor**, escalate normally.

## 5. Integrity invariants (non-negotiable in every adapter)

1. Only the orchestrator writes the ledger and playbook. Executor diffs
   touching them are rejected at VERIFY.
2. Any acceptance failure while an entry was referenced ⇒ instant quarantine.
3. Playbook hard cap 150 lines; evict lowest hits, oldest first.
4. A quarantined entry is never applied until revised.
5. Executors report playbook feedback (`applied → pass|fail` / `stale: why`)
   but never self-update counters.

## 6. Single-agent degradation (CLIs without subagents)

Phases replace agents: the one agent announces its current phase
(RECON/PLAN/EXECUTE/VERIFY/DISTILL) and applies that phase's constraints.
Model tiering happens through whatever the CLI offers — per-session model
flags, `/model` commands, profiles, or architect/editor splits. Where no
switching exists, successful playbook hits may still reduce turns and context;
net savings depend on fully loaded costs, including failures and escalations.

## 7. Deterministic routing advisor (optional)

`bin/tierdecay.js` is the reference, zero-runtime-dependency advisor. Markdown
remains authoritative; the engine is read-only except for one write path the
orchestrator invokes on existing state, `observe --append`, which validates a row and inserts it
into the ledger under a lock, atomically. `init-measured` creates a new file
only. `collect` plans supervised sampling. `doctor` checks the state's health
for CI; `mcp` serves the same functions to any MCP client (read-only unless
explicitly started with `--allow-ledger-append true`). `status` lists each class's route and the
bookkeeping the orchestrator owes (decay due, recertification, missing PRIORS);
`export` hands the posterior to native routers (Claude Code agents with alias
and effort, Codex roles with reasoning effort, Antigravity subagents with model
class, Cursor model/Auto goals, JSON) or compiles live entries into Agent
Skills; `bench` replays potential outcomes under seeded permutations to measure
order sensitivity. Its default `shadow` policy always keeps the
legacy §2 decision effective. `optimize` is explicit opt-in and requires a
calibrated economic configuration. See `ROUTER.md` and `schemas/`.

Safety precedes optimization: request risk must exactly equal the rubric risk;
critical or risk-3 work is T3; T0 is never an execution result. Quarantine and
sticky floors apply to the whole exact class, even without a referenced ID. A
lower candidate requires an explicitly referenced live playbook and is at most
one tier below provenance. Statistical evidence never crosses exact
`(class, risk, epoch, executed)` cells. Legacy rows remain readable but are not
measurements. State ambiguity or invalid numeric data is an error, not a guess.

The advisor is deterministic: no network, clock, randomness, locale ordering,
or state writes outside `observe --append`; observations sort by `obs_id`; canonical parsed state is
SHA-256 hashed. Replay requires potential outcomes for all executable tiers
before reporting causal regret. Synthetic fixtures are not real benchmarks.
