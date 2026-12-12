# FullSend document result and export delivery repair

## Scope and root causes

Knowledge results exposed canonical destinations as `link=/path`. The live
model twice copied that field label into an href. The correction places one
escaped Markdown link where each result already names its resource. The nine
result sites are search, read, page tree, task-linked list, space catalogue,
empty space, space header, compose and edit. `nessie_link` and those sites now
share one formatter; canonical paths and access decisions are unchanged.

The later spreadsheet trial saved a valid XLSX but refused requested posting:
`Each attachment must be one of your own still-unlinked uploads in this organization.`
The export stored `uploaderId: null`; canonical message delivery correctly
claimed only the effective requester's pending upload. Exports now resolve that
same requester from the admitted actor context, ignoring model-supplied owner
fields. A run without a person cannot invent one. Message visibility, selected
team, disclosure stamping and transactional attachment claims are unchanged.
Requested posting refusals are failed, correctable tool results with the exact
cause and saved attachment/download metadata, rather than successful exports
that falsely imply the requested delivery worked.

No agent/system prompt, tool description, application link parser or sheet-link
format was changed. This fixes tool output and ownership; it does not claim a
live model will now always choose a correct final href.

## Final document target settlement

A compose can save successfully after streamed metadata remains NULL. The final
claim-fenced save now records the actual filename and authorized destination
pair, including the person's override. Partial target updates only apply while
streaming and announce only the supplied title after that write succeeds.
Unvalidated destination IDs/names are deferred until the authorized save.
REST hydration uses the canonical selected-team/current-viewer space predicate
for legacy persisted targets too, and admits a parent only in that space with
version disclosure. No reader, disclosure or executor authority is widened.
`test:document-recovery` includes real database NULL-target, override,
delayed-update and guessed private/sibling target regressions on the worker,
and legacy-target/revocation/list/detail checks on the API. Retarget parents
must pass current version disclosure, and target notifications are content-free
so the actor's authorized private name is not broadcast to other room readers.

## GBP formatting fidelity

The original fictional workbook had valid numeric inputs and formulas but bare
`£#,##0.00` formats; the pinned formatter reported `#VALUE!`. The bounded shared
guard rejects that unsupported GBP literal before mutation, including before
`clear:true`. Quoted, escaped and bracketed currency forms remain exact. Raw
Node/WASM cases reproduce the defect independently of the guard. A real-DB
case covers useful quoting guidance, unchanged head/version/styles/inputs on
refusal and corrected quoted formatting. The positive correction exposed and
now covers the existing clear/style operation-ID collision: distinct deterministic
step keys preserve both edits and idempotent replay without advancing the head.
This does not claim comprehensive format parsing or rewrite historical workbooks.

## Context size

For a synthetic ASCII resource named `Linen costs`, the UTF-8 output deltas
against the previous nine templates are below. Identifiers, status, snippets,
content and version metadata are held constant. These are template byte
measurements, not provider token measurements or production content.

| Result | Before bytes | After bytes | Delta |
| --- | ---: | ---: | ---: |
| One search hit | 159 | 154 | -5 |
| Read title and retained metadata | 175 | 173 | -2 |
| Page tree row | 133 | 131 | -2 |
| Task-linked list row | 149 | 147 | -2 |
| Space catalogue row | 111 | 109 | -2 |
| Empty space | 94 | 92 | -2 |
| Space header | 77 | 75 | -2 |
| Compose result | 228 | 223 | -5 |
| Edit result | 188 | 183 | -5 |

Escaping adds one byte per backslash or square bracket in a resource label.
Titles are not duplicated. Stable instructions gain **zero bytes**; formatter
extraction leaves `nessie_link`'s existing escaping and destination behavior
unchanged. Successful export/post output shapes gain zero bytes; a synthetic
refused-post response is 224→225 UTF-8 bytes including the new failure prefix,
with fixed IDs/cause and the saved download replacing the old hint.

## Verification

The focused selectors use Turbo with `DATABASE_URL` exported:

```sh
pnpm exec turbo run test:document-links --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:sheet-export --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:document-recovery --filter=@nessie/worker --concurrency=2
pnpm exec turbo run test:document-recovery --filter=@nessie/api --concurrency=2
pnpm exec turbo run test --filter=@nessie/schemas --concurrency=2
pnpm exec turbo run test --filter=@nessie/spreadsheet --concurrency=2
pnpm exec turbo run build lint typecheck --filter=@nessie/worker --filter=@nessie/knowledge \
  --filter=@nessie/spreadsheet --filter=@nessie/api --filter=@nessie/schemas --concurrency=2
```

`test:document-links` covers canonical encoded paths, unsafe label characters,
read/search/list/compose/edit results and the existing knowledge access tests.
`test:sheet-export` uses a dedicated migrated database, real IronCalc and the
canonical message door. It covers thread/channel posting, the actual delegated
requester, ignored supplied owner IDs, correctable destination repair with a
retained saved artifact, wrong-owner/already-linked rejection, restricted
source refusal before storage, no-person refusal and sibling-team denial.

All focused checks passed on Windows Minis using the dedicated migrated
`nessie_document_result_links_test` database. The final source/static revision
is `460cb53cd359d0fc12787357d71907ca76151378`; its last change removes an
unused type-only import and does not change emitted runtime behavior. The
proof-document commit that follows changes documentation only.

| Gate | Tested revision | Passed / skipped | Safe log filename |
| --- | --- | --- | --- |
| Schema contract | `6aec86380` | 570 / 0 | `schema-contract-current.log` |
| Pinned Node/WASM spreadsheet suite | `7230867cc` | 156 / 0 | `currency-pinned-final.log` |
| Knowledge result links | `6aec86380` | 35 / 0 | `document-links-current.log` |
| Export delivery and durable GBP format/replay | `29d7ce789` | 11 / 0 | `sheet-export-29d7-final.log` |
| Worker document recovery | `29d7ce789` | 30 / 0 | `document-recovery-29d7-final.log` |
| API document recovery/target authority | `b42e76c56` | 19 / 0 | `document-target-api-b42-final.log` |
| Five-package build/lint/typecheck and dependency chain | `460cb53cd` | 108 tasks successful | `artifact-static-460-final.log` |

Each earlier gate's tested area remains behaviorally unchanged in subsequent
revisions: later changes there only refine fixtures/formatting or remove the
unused type import. The table preserves the exact revision of each proof. Local test tasks bypassed test-result caching; dependency builds
and static tasks used the normal shared Turbo cache. The static gate includes
the required worker build, and all 28 changed code files satisfy the 500-line
limit. No build or test ran on the Mac.

The passing logs exist under `.evidence/` in the dedicated Minis checkout
`C:/Users/ondre/Projects/Nessie/.worktrees/fullsend-document-result-links`
and were copied individually to the same directory in the assigned Mac
worktree. Archive these seven named logs outside disposable worktrees before
cleanup; do not archive environment loaders or the whole evidence directory.
No owned test/server process needs to remain alive. The isolated database is
retained for coordinated cleanup, not as a service prerequisite.

Diagnostic history is not a pass: the first cold build was intentionally
paused before assertions; initial export runs exposed missing fixture grants,
the clear/style collision and an incomplete command-attachment metadata tuple.
The initial API run denied a deliberately revoked target earlier than the
fixture expected; its controlled revocation now occurs after the actual
override write to prove the late summary/event fence. The first static run
found the unused type import; the final warm retry passed all 108 tasks.

No paid provider call, production write or live re-export was performed by
this tranche. These are synthetic real-database and pinned-engine proofs,
not a complete repository CI pass or production acceptance. Post-deployment
model/rendered-link and exported-file delivery acceptance remain separate
live checks owned by the release orchestrator.
