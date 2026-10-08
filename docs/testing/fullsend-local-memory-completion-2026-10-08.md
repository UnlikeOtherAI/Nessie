# Explicit personal saved-memory completion — 2026-10-08

This follow-on repairs the local preference doorway and structural recall. It
never enables Remember or changes its deployment/migration ceiling. No paid
provider or production mutation is part of this fixture verification.

## Authority and user flow

The existing Agent Documents | Memories pane is the home; the Agent page and
Knowledge doorway already reach it. It now lists the authenticated person's
explicit local personal preferences even while learned memory is off or the
Remember connection is absent. Correct uses the existing editor and creates an
immutable successor; Forget soft-retires the exact record. Seven locales retain
one shared pane/editor, with accurate active-local versus draft-service labels.

Every operation resolves the selected-team person's current readable places and
checks the original raw-human message, saving run/agent, source channel/team,
audience, and all original disclosure/basis sources. A known ID, an organization
role or entitlement in a sibling team is insufficient. The correction carries
those exact original sources and an explicit supersession/audit receipt.

A linked Remember revision keeps its materialisation, draft correction and
whole-record Forget authority. Its materialised record must name this exact
Thought. A failed remote Forget can be retried through only its already-forgotten
linked tombstone by the same currently entitled authorizer; read, correction and
recall still deny that tombstone. Local retirement never claims remote erasure.

Automatic recall adds at most five current explicit preferences in a canonical
single-person ordinary Agent DM on that person's own interactive raw-human turn.
It runs before the requested-read boundary opens, without opening it early.
Shared rooms, second members, foreign teams/users, missing/unknown original
sources, delegated/background runs and project-write/private-checklist floors
exclude this path. It records canonical recall receipts and full private lineage,
deduplicating against semantic results and Remember projections.
Those existing floors still exclude keyed automatic preferences when the
resolved toolset holds project-write or private-checklist capabilities, even in
a canonical owner-only private conversation. The fixture proves the eligible
case and the exclusions; it does not claim universal automatic recall for every
knowledge-work agent. Live toolset facts and behavior still require verification.

## Context size and prompt preservation

The existing total of five Thought memories and 220 UTF-16 code units per rendered
entry are unchanged. The existing numbered envelope is at most 1,148 UTF-16 units
or 3,348 UTF-8 bytes (the latter is the worst BMP encoding at the character cap).
Nessie's existing character estimator prices that envelope as at most 291 tokens
including its four-token message overhead; this is an estimator, not a claim
about a provider tokenizer. Local preferences replace available slots, not a
second five-item envelope. Remember's existing separate projection is unchanged.

Source comparison against base `0fd6dba19` confirms these existing functions are
byte-identical:

| Function | SHA-256 of source function |
| --- | --- |
| `buildMemoryContext` | `9439aaa194d017c41e7c9721d9b372da0cc78558f6e4cc308378f3f5ac9a2693` |
| `buildMemoryToolsBlock` | `f2a1e411cfa46b7e715db4049c6fcae2c3f556f226bff00b16b0c25d050b7a9c` |

No stable model instruction or prompt text changed. The real worker fixture
measures one representative preference at **81 UTF-8 bytes / 81 UTF-16 units /
25 estimated tokens**. Five capped ASCII preferences measure **1,148 bytes /
1,148 units / 291 estimated tokens**. Both estimates use the existing message
estimator, including its four-token overhead. The fixture also proves canonical
receipt deduplication and unchanged learning switch state.

## Verification status

All finite gates passed on Windows Minis. Runtime source was verified at
`a18651aff`; later commits only refine fixtures. The exact DB/browser fixture tip
is `374593594`. Final settled-animation browser proof is at `3be7357da`.
No production or paid-provider acceptance is claimed here.

| Gate | Result | Evidence under the own Minis checkout `.evidence/` |
| --- | --- | --- |
| Worker rebuild | 32/32 Turbo tasks | `memory-static-final.log` |
| Touched package lint/typecheck | 80/80 tasks, 75 cached | `memory-static-final.log` |
| Local-memory selector | Worker 19/19, API 12/12, zero skips; 37/37 tasks | `memory-local-db.log` |
| Existing Remember protocol | Memory 1/1, worker 10/10, API 23/23, zero skips; 38/38 tasks | `memory-protocol-db.log` |
| Admin dependency build | 9/9 tasks; no admin production bundle | `memory-browser-prerequisites.log` |
| Headless actual shared pane | Review, correction and Forget at 1280/390; seven locale assertions; no overflow or browser errors; screenshots after animations settle | `memory-browser-settled.log` |

Selector counts include deliberate overlap in the linked Forget tests. They are
reported per gate, rather than presented as unique cases. The disposable fixture
database is `nessie_local_memory_test`; all own servers and tests were stopped
after verification, and its resource lane was released. Ports were 5834/5835.

The own Mac and Minis worktrees contain the same eight final screenshots under
`.evidence/memory-screenshots/`: `saved`, `correction`, `forget-confirm`, and
`forgotten`, each at `1280` and `390`. The root verified all eight screenshots
and the gate logs are also archived outside the disposable worktrees under
the task artifact directory `fullsend-evidence/local-memory/` (screenshots in
`screenshots/`). Preserve that archive during worktree cleanup.
The first empty browser proof diagnosed
missing compiled `client-core` in the fresh checkout; the canonical admin
dependency closure was built before the passing rendered run. Earlier API
fixture assertions were corrected to reflect canonical Agent denial after
private-home revocation and the fact that leaving a public room does not revoke
its read access; no authority gate was loosened.

Required commands use this branch's own Minis checkout and dedicated migrated
database, with `DATABASE_URL` and the hosted test ring exported:

- `turbo run test:local-memory --filter=@nessie/worker --filter=@nessie/api --concurrency=2`
- `turbo run test:remember-protocol --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/memory --concurrency=2`
- Build/lint/typecheck of touched packages, including worker rebuild.
- Fresh checkouts first generate Prisma, build the billing statement protocol,
  and use `turbo run build --filter=@nessie/admin^... --concurrency=2` for the
  browser's shared JavaScript exports. The latter omits the admin bundle.
- `@nessie/admin test:e2e:local-memory`, headless at 390/1280 pixels and locale assertions for all seven languages.

The local-memory selector also runs the existing canonical memory containment,
lineage and rendering unit regressions after their cohesive extraction.
The DB suites cover disconnected review/correct/forget, immutable retirement,
concurrent correction, original source and sibling-team/user denial, linked
outage retry, unknown original authority, shared/background/write-floor recall
exclusions, stable five-slot projection and canonical recall receipts. Browser
proof uses the actual shared pane/controller with a bounded API stand-in; it does
not stand in for the real database authority suite or uncoached production use.
The production follow-up remains a freshly deployed user's ordinary private
conversation: confirm spontaneous application of an explicitly saved preference,
then review/correct/forget it through Memories and confirm a fresh conversation
does not revive the retired text. These gates do not enable Remember or prove
remote grant revocation atomicity; its existing release blocks remain separate.
