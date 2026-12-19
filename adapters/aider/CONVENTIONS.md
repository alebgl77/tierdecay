# TierDecay Protocol — Aider adapter (CONVENTIONS.md)

If routing state exists in both `.claude/` and `.tierdecay/`, pause until
one ledger and playbook pair is selected. Check both for quarantines and
floors. A shared `MODELS.md` or router config alone is not a second history.

Aider's architect/editor split IS a two-tier router: the architect model
plans (T3/T2), the editor model applies (T1). TierDecay adds the ledger, the
playbook, and the decay rules on top. State: `.tierdecay/ledger.md`,
`.tierdecay/playbook.md` (add both with `/read-only .tierdecay/`).

## Rules for the architect
- Recon first (read-only, ≤400 words). Critical work, risk 3 on the request or live entry, conflicting declared risks, or any class
  QUARANTINE entry → T3; an epoch change → RECERTIFY at provenance.
  Respect sticky floors, then route before designing: a live
  playbook entry (not quarantined) outranks PRIORS — the editor model gets the
  entry verbatim and you keep your design minimal (PROBE); else PRIORS (≥3
  rows) override scoring. Otherwise score ambiguity+depth+blast+risk
  (0–3=T1 · 4–6=T2 · ≥7 or any axis scores 3=T3) and say which tier the task deserved.
- Every design carries explicit ACCEPTANCE criteria the editor must satisfy.
- Critical surfaces (security, auth, money, migrations, public contracts):
  end with a review hunt — boundaries, races, injection, authz, silent data
  loss — and an APPROVE / APPROVE-WITH-NITS / BLOCK verdict.

## Rules for the editor
- Smallest diff satisfying ACCEPTANCE. Mirror repo conventions. Never touch
  `.tierdecay/`. Report `PLAYBOOK: PB-<n> applied → pass|fail` or `stale`.
- Never apply a QUARANTINE entry until the architect revises it.

## DISTILL (end of every task — architect dictates, user confirms)
- One ledger row: `| date | class | predicted | executed | outcome | esc | playbook |`
  (retain measured rows and view the last 50 with `tierdecay history`). Class signature: 2–4 hyphenated tokens
  `verb-object-surface` — reuse an existing one before minting a new one.
  Full protocol: `.tierdecay/PROTOCOL.md`.
- After a high-tier success on a recurring class: ≤15-line playbook entry
  (WHEN/DO/VERIFY, provenance, hits, risk, epoch). 3 / 4 / 5 probe hits (risk
  0 / 1 / 2; none = 2; risk 3 never decays) → class drops a tier (rewrite
  provenance); epoch changed → recertify at provenance; probe fail →
  QUARANTINE + sticky floor. One
  escalation = 2 failed acceptance runs at a tier ⇒ retry one tier up; 2
  escalations → raise default. Any acceptance failure while an entry was
  referenced → QUARANTINE it immediately.
- Cap 150 lines; evict lowest hits, oldest first; decisions only, never
  diffs or secrets.
