# Documents recovery delivery contract

This server tranche starts at first-batch checkpoint `826ba8af8507afc605962dce9140680ef5aaf675`.
It combines N51 attachment ownership, N61 atomic core updates, N63 native source
lock ordering, N60/N62/N68 receipt/CAS contracts and bounded N02 document-stream
recovery. Historical donor test results do not establish acceptance of this
newly assembled tree. Initial assembled-tree results and the remaining focused
correction are recorded below; there is no aggregate passing runtime claim.

## API and schema dependency note for the Admin consumer

- Native `POST /api/knowledge-base/spaces/:spaceId/pages` accepts an optional UUID
  `Idempotency-Key`, preserving the normal PageRecord response. The receipt is
  atomic with the page, initial version and hooks.
- `GET /api/knowledge-base/spaces/:spaceId/page-creations/:key` waits for the
  original write and returns `{page,creation:{key,contentHash,parentPageId,
  createdRevision,createdVersionId}}` under current actor/team/space/page access.
  Original proof remains immutable. A missing receipt is 404; retained deleted
  page proof is 410; changed exact input on key replay is 409 after authorization.
- Apply immutable migration `20261014224000_knowledge_page_creation_receipts`
  and generate Prisma before compiling or running the focused database gate.
  It adds only the receipt model/relation; no identity migration is included.
- A location-only retry uses the existing move endpoint with `If-Match` and
  omitted `position`: append under the tree lock, or same-parent no-op after
  revision checks. Explicit reorder keeps its existing meaning.
- Human publication still requires the current-main strict
  `{expectedVersionId: UUID}` body. Optional `If-Match` adds revision CAS; exact
  version admission and idempotent same-version publication remain. Existing
  actor attribution, provenance, body-sharing grants and public readers remain.

The real shared editor and standalone window must persist the original UUID and
exact submitted body before sending, resolve an unknown outcome through the
receipt, retain newer typing and the original revision/version, and never treat
a current GET as permission to overwrite a different writer. Draft cleanup and
closing must belong to the exact mounted editor and submitted words. Pending
move/publication commands preserve their own baseline and require an explicit
retry. Platform Skills uses the shared editor but its separate provider contract;
native reload receipts must not be invented for that provider. Preserve current
publication-menu expectedVersionId and published-body sharing controls.

## Locking and focused gate

Native writers acquire source policy locks before page and attachment locks.
Core updates lock the union of every mapped owner before any page; attachment
claims use sorted row locks shared with chat claims. The public native page-lock
helper retains SHARE serialization for existing source readers. Its write arm
uses policy-before-page ordering for published-body grant writes, preserving
their serialization against native version/publication writers.

The focused Turbo task is `test:documents-recovery` on API and knowledge, with
normal `^build`, exported exclusive migrated `DATABASE_URL`, UTC and the hosted
fixture encryption ring. It includes receipt/append/CAS/attachment and real
core/native overlap scenarios. The same task includes strict exact publication
after receipt replay, original publication attribution, existing published-body
grant HTTP admission, the reconciled source-reader/write lock protocol and
original-proof/TTL/EOF recovery through the real HTTP/client parser. A
document-specific organization gate asks canonical live authority before page
access using the connection's original assertion and selected team. User/thread
replay and their admission remain unchanged. Denial or authority outage ends
the old document lane so existing reconnect/REST catch-up can recover without
a later event.
The source was assembled without runtime operations. Parent integration owns
combined verification and PRs.

## Initial delivery-tree verification and retained failure

Frozen checkpoint `0e5be6be6a916a461d0f8876f45061f26db457e6`, tree
`baad07504985e9e6c61cc935fac73140a7858e70`, was verified on Maxis with the new
isolated Fedora PostgreSQL database `nessie_documents_delivery_20261015` through
the preserved owned loopback forwarding on 55446. Earlier databases were not
reset or migrated. Prisma generation passed and the database's migration table
confirmed all 605 immutable migrations applied.

- The serial `test:documents-recovery` gate passed knowledge 10/10, API 36/37,
  with zero skips. Turbo reported 36/37 tasks successful, eight cached,
  7m9.071s. The sole failure was the stale publication revision response: HTTP
  400 generic mutation failure instead of HTTP 409 page revision conflict.
- The separately allocated API production-source typecheck passed 36/36 tasks,
  eight cached, 7m11.462s. This is not a static typecheck claim for test files.
- The new receipt/publication/provenance/body-sharing combination, existing body
  disclosure admission, receipt commit/rollback, attachment and native/core
  ordering, append/reorder, document original-proof/TTL/EOF, sharing and replica
  cases passed. Those cases were not repeated after this scoped correction.

The owning mutation mapper now recognizes only
`KnowledgePageRevisionConflictError` and uses the existing revision-conflict
response helper, including `details.currentRevision`. Other conflict, inference,
Prisma and generic error mappings are unchanged. Update and move callers keep
their existing explicit revision catches/messages. Required expectedVersionId,
version-mismatch refusal, publication attribution and body sharing are unchanged.
The original failing assertion remains and additionally checks currentRevision.

The narrow follow-up, completed under a separate allocation as recorded below, is:

```sh
pnpm exec turbo run test:documents-publication-cas --filter=@nessie/api --concurrency=1
```

It selects only the exact failing publication case, retains normal `^build` and
the database/UTC/test-ring environment, and does not rerun the 47-case gate.

All raw evidence is outside disposable worktrees at
`C:/Users/ondre/.codex/audit-evidence/documents-delivery-20261015/`:
`prisma-generate-0e5be6be6.log`, `prisma-migrate-0e5be6be6.log`,
`migration-count-0e5be6be6.log`, `documents-tests-0e5be6be6.log`,
`documents-api-typecheck-0e5be6be6.log` and `release-0e5be6be6.json`.
The test log SHA-256 is
`6ce36abe395339171473d30149d049f13cde82b898d84a7d23c585df7382a801`;
the typecheck log SHA-256 is
`dcda9498e33f72be5f87965528101b1cef19b1759e5a7bc66d79061e61594919`.
The failed fixture remains in that isolated database: organization
`ca3922f4-22e9-4cc4-8ac8-c2f8e58ffe02`, user
`dd500aea-af4b-4edd-975b-bd9dbb3f1f73`, project
`dad25ef9-b1e4-4642-9159-e233b2379bb0`, team
`9c13ab22-be94-4616-927a-257359fab983`, space
`5a594352-d7c0-4dd4-9b49-921fdb93a9fc`. No failed record was cancelled, deleted,
or manually repaired. Before editing the mapper, both runners exited and a
scoped process/recursive-ancestry check found zero owned verification children;
the sole compiler slot was explicitly released. The database and owned SSH
tunnel remain preserved. No browser, native, UOA or unrelated suite ran.

## Corrected one-case verification

The mapper correction was reviewed at `1f1765cbf`. The sole corrected case ran
on combined checkpoint `3ad2d301d77a93d7dda5bad74e8c3564a932b40f`, tree
`2e51d75453741c737d1cc544c49da35f2edf60fb`. Backend runtime was identical to
the reviewed correction; the combined tree also contained the accepted Admin
consumer source and first-batch fixture corrections. No Admin runtime was run
as part of this backend allocation.

The full anchored selector executed exactly one case: one passed, zero failed,
zero skipped or cancelled. The other six registered cases in the file were
filtered out, not repeated or counted as passing. The case took 7657.1286ms,
the runner 11434.1471ms. Turbo completed 36/36 tasks, 34 cached, in 20.952s,
at concurrency one and max 5120 MiB. The normal worker dependency build ran
successfully under its changed first-batch fixture/package hash. The preserved
605-migration Documents database, UTC and test encryption ring were used.

The selected regression retained strict expectedVersionId publication, stale
revision HTTP 409 and currentRevision details, stale-version refusal and
same-version single-announcement behavior. Combined with the separately recorded
knowledge 10/10 and API 36 passing cases, this resolves the sole initial runtime
failure. It is not a claim that the entire 47-case gate was run again.

The external raw log is
`C:/Users/ondre/.codex/audit-evidence/documents-delivery-20261015/documents-publication-cas-3ad2d301d.log`,
SHA-256 `82cb6109324c7bcdb359dd3df6feae05c04a19a7388dfc5a2a4377cae4840670`.
The same directory holds `release-3ad2d301d.json`: runner exited zero, scoped
verification process and recursive ancestry counts were zero, and the compiler
slot was explicitly released before this evidence edit. Baseline SSH PID 35564
still owns loopback forwarding on 55446. The older failed fixture and every
original log remain untouched. No full gate, typecheck, Admin, browser, native,
UOA or unrelated verification ran under the one-case allocation.

## CI provider fixture protocol correction

PR 1337 CI run `38737215589`, other-packages job `116429739306`, reported
knowledge 219 passed and five failed out of 224. Five cases in `provider.test.ts`
failed before their intended assertions because the strict public-page fixture
did not recognize the new source-policy owner lookup. The affected assertions
cover archived publication, canonical required instruction name/location,
body-only file revisions, stale downloaded file versions and organization-scoped
move cycle walks.

The fixture now recognizes only the complete normalized page/space/core-owner
query and checks its exact page and organization parameters. It returns the
fixture's explicit empty agent-owner set. Its unexpected-query default, page
and space lock admission, and all original provider assertions remain intact.
No production lock, query, authority or error contract changed.

The proposed narrow gate, unrun pending explicit allocation, runs just that
ten-case unit file through the normal dependency chain:

```sh
pnpm exec turbo run test:documents-provider-fixture --filter=@nessie/knowledge --concurrency=1
```

Use the standard exported database/UTC/test-ring environment and 5 GiB bound.
These fake-provider cases do not claim PostgreSQL coverage. They do not repeat
the Documents database, typecheck, browser or native gates.

The complete failed CI proof remains outside the worktree at
`C:/Users/ondre/.codex/audit-evidence/documents-delivery-20261015/ci-38737215589-other-packages-116429739306-complete.log`,
SHA-256 `38cfe732e80c73d93924dd2b252f7237dbcac97f99f631cb016b515fd318b3ec`.
The initial zero-byte raw capture is retained separately. Original failed
database fixtures, older logs, schema and owned tunnel remain preserved.

## CI worker knowledge fixture corrections

The same CI run's worker unit job `116429739464` passed 2502/2505 cases.
Its three failing draft-write cases reached the canonical append writer but
lacked `knowledgePage.aggregate` in their fake. That fake now asserts the exact
space/root/live-sibling `where` and `_max: {position:true}`, returns maximum
position seven, and verifies that ticket-bound, default-task and delegated-PA
pages append at position eight. Original task and user-access/agent-authorship
assertions remain intact.

Worker database job `116429739477` passed 495/498, with two failures and one
skip. Both publication races timed out while their observer waited for the old
`FOR UPDATE` spelling. The canonical writer now uses `FOR NO KEY UPDATE`; both
spellings conflict as required with the existing competing writers. The
observer matches only the complete page/organization lock query, verifies its
parameters and signals immediately before the real database lock. The existing
20-second transaction timeout, `pg_blocking_pids` check, refusal handler,
winner, published pointer and version assertions are unchanged. No production
deadlock or production-code defect is established by those timeouts.

The publication cases opt into success-only cleanup in their existing shared
email-reply fixture. The hook is registered before setup, failed rows and known
organization/user IDs remain available, and Prisma always disconnects. Other
existing consumers keep their prior cleanup mode. No existing database rows
were changed during this source-only correction.

Narrow normal-chain gates, executed under the separate allocation recorded below:

```sh
pnpm exec turbo run test:documents-worker-write --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:documents-publication-lock --filter=@nessie/worker --concurrency=1
```

The first uses three full anchored test names; the second runs the two real
PostgreSQL race orderings. Both retain `^build`, the standard exported
database/UTC/test-ring environment, cache bypass and 5 GiB limit. They do not
repeat the earlier Documents, provider, typecheck, browser, native or UOA gates.

Complete original CI logs remain outside the worktree in the same external
evidence directory: `ci-38737215589-116429739464-complete.log`, SHA-256
`5275f76403b7bc98c4133c10046d0a1d246c38b4cde094e2b5562dde8d60e737`,
and `ci-38737215589-116429739477-complete.log`, SHA-256
`33d33fe3f2d9f84f39fd0cf83f8166c2fe49d8c02c40548e7fafd6c9d013054d`.

## Corrected worker fixture verification

Both gates ran serially on frozen checkpoint
`3d696d91854702960426f8b8d8c7a43dd237cf30`, tree
`7e720f004f4367128ddf50e7a9d55937c6c658eb`, exactly matching reviewed parent
`576022f9fc10beb2cb8495b29ece6f1a55f0a163` by tree and zero diff. Local
compilation and tests ran on Maxis; real PostgreSQL ran in the preserved isolated
Fedora Documents database through owned loopback forwarding on 55446. A read-only
preflight confirmed 605 applied migrations, zero unfinished migrations and the
receipt/version tables. No migration, reset, new database or global queue repair
was performed. Both commands used normal `^build`, concurrency one, max 5120 MiB,
exported `DATABASE_URL`, UTC and the CI encryption ring.

- The three full anchored draft-write cases passed, zero failures, skips or
  cancellations. Fourteen other registered cases were filtered out. The unit
  runner took 3949.8912ms; Turbo completed 33/33 tasks, 28 cached, in 31.854s.
  The exact aggregate scope and highest-sibling position, task/default behavior
  and delegated user access with agent authorship assertions all passed.
- Both real publication race orderings passed, zero failures, skips or
  cancellations. Amendment-first took 4441.8671ms and publication-first
  4295.0209ms; runner 10912.3808ms. Turbo completed 33/33 tasks, 32 cached, in
  11.892s. The original real blocking, conflict, winner, published pointer and
  retained version assertions passed without increasing either timeout.

Raw logs remain outside disposable worktrees in the existing evidence directory:

- `documents-worker-write-3d696d918.log`, SHA-256
  `5f3bcde8563524856b3a7138505d0cc96b12749c5d6239aa09a3ee1cd823b12c`.
- `documents-publication-lock-3d696d918.log`, SHA-256
  `6524557a209950f4a03fd2848c73af40919ccbca43a4428900365930c570aea3`.
- `worker-compatibility-3d696d918.log` and `release-worker-3d696d918.json`.

Both runners exited zero. A scoped Node/Turbo/pnpm and command-wrapper inventory
plus recursive ancestry check found zero owned verification processes. The sole
compiler/PostgreSQL slot was explicitly released before editing this evidence.
Baseline SSH PID 35564 still owns loopback 55446. Successful fixtures cleaned up
only their own rows; the previous failed fixtures and raw CI/local logs remain
untouched. No prior passing provider/Admin/Documents gate, broader worker suite,
typecheck, browser, native or UOA verification was repeated. These five targeted
passes resolve the specific fixture failures; final CI/PR acceptance remains
integration work.
