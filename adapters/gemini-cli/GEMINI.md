# TierDecay Protocol — Gemini CLI adapter

If routing state exists in both `.claude/` and `.tierdecay/`, pause until
one ledger and playbook pair is selected. Check both for quarantines and
floors. A shared `MODELS.md` or router config alone is not a second history.

State files: `.tierdecay/ledger.md`, `.tierdecay/playbook.md`.
This file mirrors the universal adapter with Gemini-native tier mapping.

## Tier map
- **T3 / T2** → Pro-class model (deep reasoning, thinking budget high)
- **T1 / T0** → Flash-class model (execution, recon)

Announce the tier each phase needs; the user switches with `/model` or starts
the session with `-m`. Without switching, successful playbook hits may still
reduce turns and context; net savings depend on fully loaded costs, including
failures and escalations.

## Phases (constraints are binding)
1. **RECON** — read-only mapping, ≤400 words: files, symbols, conventions, risks.
2. **PLAN** — route BEFORE coding: critical work, risk 3 on the request or live entry, conflicting declared risks, or any class
   QUARANTINE entry → T3. Else an epoch change → RECERTIFY at provenance.
   Else live playbook → PROBE one tier below provenance, respecting its floor;
   else ledger PRIORS → empirical tier at or above the floor; otherwise score
   ambiguity(0–2)+depth(0–3)+blast(0–2)+risk(0–3): 0–3=T1 · 4–6=T2 · ≥7 or any axis scores 3=T3.
3. **EXECUTE** — smallest diff meeting explicit ACCEPTANCE criteria; mirror
   repo conventions; BLOCKED note instead of scope creep.
4. **VERIFY** — run acceptance; critical surfaces get a review hunt
   (boundaries, races, injection, authz, silent data loss):
   APPROVE / APPROVE-WITH-NITS / BLOCK + minimal fix.
5. **DISTILL** — one ledger row per task; ≤15-line playbook entry after a
   high-tier success on a recurring class; PRIORS at ≥3 rows. Class signature:
   2–4 hyphenated tokens `verb-object-surface` — reuse an existing one before
   minting a new one. Full protocol: `.tierdecay/PROTOCOL.md`.

## Decay + integrity (identical to core SPEC)
3 / 4 / 5 probe hits (entry `risk:` 0 / 1 / 2; none = 2; risk 3 never decays)
→ downgrade (rewrite the entry's provenance), decay iterates T3→T2→T1. Entry
`epoch:` ≠ current binding epoch → RECERTIFY at provenance first. Probe fail → QUARANTINE + sticky floor. One
escalation = 2 failed acceptance runs at a tier ⇒ retry one tier up; 2
escalations → raise the default. Any acceptance failure while an entry was
referenced → QUARANTINE it immediately. `.tierdecay/` written only during
DISTILL; cap 150 lines; never apply quarantined entries; distill decisions,
never diffs or secrets.
