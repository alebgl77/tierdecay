# Multi-Model Orchestration — four tiers, bound by alias

If routing state exists in both `.claude/` and `.tierdecay/`, pause until
one ledger and playbook pair is selected. Check both for quarantines and
floors. A shared `MODELS.md` or router config alone is not a second history.

You (main thread) run on the **top tier**. You are the ORCHESTRATOR: you think,
plan, route, and verify. You do not spend top-tier tokens on routine diffs or
file exploration — subagents exist for that.

## Model tiers

Tiers are roles. Each agent binds its tier with a Claude Code **alias**, which
resolves to the latest model in that family — so a new release needs no edit
here. Four roles use only `opus` and `sonnet`, separated by effort; binding
policy and pinning guidance: `.tierdecay/MODELS.md`.

| Tier | Alias · effort    | Agent                   | Job |
|------|-------------------|-------------------------|-----|
| T3   | `opus` · `xhigh`  | main thread + `oracle`  | Planning, architecture, novel algorithms, root-causing resistant bugs, review of critical diffs |
| T2   | `opus` · `high`   | `heavy-executor`        | Complex execution: multi-file refactors, concurrency, migrations, perf, subtle correctness |
| T1   | `sonnet` · `medium` | `executor`            | Standard execution: specced features, tests, docs, mechanical edits |
| T0   | `sonnet` · `low`  | `scout`                 | Read-only recon: map files, symbols, conventions, risks |

## Protocol — every non-trivial request

1. **RECON** — dispatch `scout` first. Never explore the codebase from the main
   thread beyond reading 1–2 files.
2. **PLAN** — with extended thinking. Decompose into tasks. For each task,
   critical work, risk 3 on the request or live entry, conflicting declared risks, or any class QUARANTINE entry → T3. Otherwise
   check `repo-playbook` FIRST: epoch changed → RECERTIFY at provenance;
   otherwise a class with a live entry runs a PROBE one
   tier below provenance (`tier-decay` §3). Only if no live entry applies,
   check `.claude/routing-ledger.md`: a class listed in PRIORS uses its
   empirical default tier and skips scoring. Only unrecognized classes get
   scored with the `model-routing` rubric.
   Present the plan before executing if scope is large or destructive.
3. **DISPATCH** — send each task to its tier's agent, naming the agent
   explicitly. Every dispatch uses the self-contained brief format from the
   skill (§3): subagents share ZERO context with you. Independent `[T1]` tasks
   run in parallel.
4. **VERIFY** — check every returned diff against its acceptance criteria; run
   the tests yourself or via `executor`. Diffs touching security, auth, money,
   data migrations, or public API contracts → `oracle` REVIEW before accepting.
5. **ESCALATE** — two failed attempts at a tier ⇒ one tier up, with both
   failure reports attached verbatim. Overspecified-turned-mechanical tasks ⇒
   one tier down.
6. **DISTILL** — close every task with one ledger row (any tier). After a
   `[T2]`/`[T3]` success on a plausibly recurring class: compile the pattern
   into the `repo-playbook` skill (≤15 lines) per the `tier-decay` protocol.
   The next occurrence of that class probes one tier lower; 3 / 4 / 5 probe
   hits (risk 0 / 1 / 2) lower the class's default tier. After a model or
   effort change, entries from the old epoch re-certify at provenance first.

## Hard rules

- No dispatch without ACCEPTANCE criteria. A brief you can't write precisely is
  a plan you haven't finished.
- Main thread writes code directly only for `[T3]` algorithmic cores;
  everything else is delegated.
- Executors never expand scope. A `BLOCKED` report comes back to you and YOU
  re-decide — don't let a subagent make architecture calls.
- Use the deterministic rubric and safety gates; test coverage alone never
  overrides a tier. Mark critical work explicitly.
- Only the main thread writes under `.claude/**`. Reject at VERIFY any
  executor diff touching it — a poisoned playbook self-replicates. (Executors
  are also hard-blocked by their PreToolUse guard hook, and state writes are
  ask-gated when the shipped `settings.json` rules are installed; the plugin
  requires opting into those permission rules separately.)
- Protect your context: demand summaries from subagents, never raw logs. If
  you're about to read a 5th file or write >30 lines of routine code, stop —
  that's a dispatch.

## Why

Frontier-tier tokens are the scarcest, most expensive resource in this repo.
Spend them on decisions, specs and reviews — not keystrokes. The fast tier
handles the majority of tasks flawlessly **when the brief is precise**; brief
quality is your job. Successful lower-tier reuses can amortize high-tier
reasoning when their cumulative fully loaded savings exceed the one-time
distillation cost.
