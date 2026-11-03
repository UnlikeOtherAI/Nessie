# r1 — remember.ninja: one lifecycle rule, promotion by use, and the package Nessie consumes

Repo: remember.ninja (`origin/main` `f20309f`). Wave 0. Depends on nothing.
Branch `codex/learning-lifecycle` (the repo's recent convention), worktree
under its `.worktrees/`. Follow its AGENTS.md: one export per file, 500-line
cap, immutable migrations under `migrations/v1/`, `pnpm generate` after a
schema change, tests before commit.

## Outcome

The learning registry can promote a procedure, template or example on
evidence from production use, reject or suspend it on failure, and lets any
agent in the team report use on a shared lesson. The rule is one pure
function in `@remember-ninja/learning`, which Nessie also runs offline, and
the procedure format lives beside it so both sides validate the same body.

## Ownership area

May edit:

- `packages/learning/src/lifecycle.ts` (new): `learningTransition(state,
  event): LearningState`, `LearningEvent` union, `ACTIVATION_PASSED_USES = 2`,
  `initialState(admission)` (the rule from `learning-admission.ts:60-66`
  extracted verbatim). `packages/learning/src/procedure-format.ts` (new):
  `PROCEDURE_ANCHORS` (from `learning-admission.ts:12`), `TEMPLATE_ANCHORS`,
  `parseProcedureMarkdown`, `validateProcedureMarkdown(markdown, role)`
  returning typed errors. Both exported from `packages/learning/src/index.ts`;
  `packages/learning/openapi.json` regenerated; `README.md` updated.
- `packages/learning/src/records.ts`: `DescriptorSchema` and `materialise`
  result gain `estimatedBytes`; `estimatedTokens` becomes
  `ceil(bytes / 4)` (documented as an estimate); `use` gains optional
  `contextTokens` already present — confirm; `UseKind` unchanged.
- `packages/api/src/learning/learning-measurement.ts`: `use` with
  `kind: outcome` runs `learningTransition` inside the same
  `learningTransaction` under the team lock and writes the new state;
  `activate` accepts `role ∈ {procedure, template, example}` and, for
  `risk ≠ consequential_write`, no trial plan (the person's decision through
  Nessie's Save authority is the approval); `suspend` on a `candidate` /
  `provisional` sets `rejected`.
- `packages/api/src/learning/learning-service.ts:111-145`: `use` and
  `verify` use `assertReadableCohort` (same team, shared cohort readable by
  `TEAM_ROLES`) instead of `assertCohort`; `activate`, `suspend`, `planTrials`
  keep the exact cohort. Receipts for `use`, `activate`, `suspend` return
  `{ revisionId, state, stateReason }`.
- `packages/api/src/learning/learning-admission.ts`: call `initialState`
  from the package; validate a procedure body with `validateProcedureMarkdown`
  and refuse an incomplete one with a typed error instead of silently filing
  `candidate`.
- `packages/api/src/learning/learning-recall.ts`: `estimatedBytes`.
- `migrations/v1/024_learning_state_reason.sql` (new): `state_reason text`,
  `state_at timestamptz` on `learning_revisions`; `025_drop_learning_outbox.sql`
  (new): drop the table and remove its writers in `learning-repository.ts:104-143`,
  `learning-measurement.ts:56,86`, `learning-service.ts:139`,
  `learning-withdrawal.ts:104` — indexing is inline and nothing reads the
  outbox (`packages/api/test/learning-registry.test.ts:141` is the only reader).
- RLS: the state write from `use` happens under purpose `human` with
  `memory.write`, which 021/023 already admit; `verify` unchanged.
- Tests: `packages/learning/src/lifecycle.test.ts`, `procedure-format.test.ts`,
  `packages/api/test/learning-measurement.test.ts` (promotion on the second
  distinct-run pass; rejection on fail; cross-agent shared `use` allowed,
  cross-team refused; `consequential_write` still needs trials),
  `learning-registry.test.ts` (outbox assertion removed), `openapi.test.ts`.
- Docs: `docs/learning-registry.md` (states, promotion by use, readable
  cohort for use/verify, bytes vs tokens), `docs/uoa-learning-authority.md`
  if the cohort rule is stated there, `docs/build-progress.md` (stale since
  PR-7c: add this tranche and the actual branch convention).

Must not touch: the HMAC proof (021), delegation, the source callback
contract, legacy assertion/corpus routes, `deploy.yml` (r2).

## The rule

See the table in [n5](n5-memories-view-lifecycle.md). Events:
`{ type: 'outcome', outcome: 'pass' | 'fail', runId, mode }`,
`{ type: 'person', reliable: boolean }`, `{ type: 'corrected' }`,
`{ type: 'forgotten' }`. Distinct `runId`s are counted from `learning_uses`
rows with `outcome = 'pass'` for that revision; `evaluation` and `canary`
modes count toward activation only when the receipt is tagged by Nessie's
harness as a verifier outcome (`reason: 'verifier'`), which keeps a scripted
pass from promoting in production — the Nessie side sends `mode: 'evaluation'`
from the harness and `production` otherwise.

## Acceptance

- `pnpm test` in `packages/learning` and the API package against
  `REMEMBER_TEST_DATABASE_URL` green, including the new cases.
- `ops/test-apply-migrations.sh` passes with 024/025 added and the ceiling
  untouched (r2 lifts it).
- `node scripts`-equivalent consumer check: a Nessie-side import of
  `@remember-ninja/learning` at the new SHA type-checks (the orchestrator
  verifies at the pin bump; r1 records the SHA in its report).
- `docs/learning-registry.md` states the three roles that can activate, the
  two paths (use-outcome, trials), and that `rejected` is now written.

## Open item carried into r2

The revocation-between-callback-and-COMMIT race
(`docs/team-isolation-learning.md:53-56`) is unchanged by r1 and remains a
release gate; r2 designs the source-epoch fence.
