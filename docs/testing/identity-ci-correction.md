# Identity reader and Designer CI correction

This source checkpoint starts from reviewed PR #1341 source
`a4841bde081e2a04b030d0e38da864191bc2a5ea`. It addresses the concrete failures
in CI run `38754282407`. Earlier successful `68394420c3` evidence belongs to
that frozen tree, not this correction. The reviewed correction was subsequently
verified at exact `f72373b74`; its scoped local results and allocation release
are recorded below. No browser or live-provider proof is claimed.

## Failures and owning corrections

| CI leg | Original result | Diagnosis and correction |
| --- | --- | --- |
| Other packages `116489360338` | Runtime 811 tests, 810 passed, 1 failed, 0 skipped | The invitation projector directly called `/org/me` outside the shared coalescer. It now uses `readUoaOrgMe`; the architecture assertion and deliberate exceptions are unchanged. |
| Worker unit `116489360571` | 2,505 tests, 2,500 passed, 5 failed, 0 skipped | Three DeepCRM failures share fake project/channel rows lacking `deletedAt: null`, which the correct generic scope matcher rejects. Those fixture facts are now present. Two managed uninstall cases lacked selected-team and current-local-authority facts; the fake now supplies them, preserving managed protection and ordinary deletion assertions. |
| Worker DB2 `116489360380` | 434 tests, 433 passed, 1 failed, 0 skipped | Designer instance visibility omitted selected-team/access context. Its owning grant/inspect verbs now admit the original run person through existing live authority and pass full normalized selected-team access to the shared list, narrowed to product project/channel memberships. The original successful owner grant/inspect/catalogue and outsider refusal assertions stay. |
| API1/3 `116489360443` | 1,235 tests, 1,227 passed, 5 failed, 3 skipped | OAuth origin tests lacked the new organisation-binding/current-membership Prisma read contract, failing before the origin checks. Only those fake delegates are added; public URL, trusted/untrusted proxy and missing-config assertions remain unchanged. |
| API2/3 `116489360574` | 1,125 tests, 1,122 passed, 1 failed, 2 skipped | Managed lifecycle fake lacked the same current local authority facts. The 409/integration-managed error and zero-mutation checks remain unchanged. |

These are 13 failing cases across the five reported legs; unrelated skipped
cases retain their original status. No other CI leg is inferred to have passed.
The duplicate CI/Desktop runs on unchanged `a484` are not correction evidence.

## Authority and freshness contracts

`readUoaOrgMe` returns the complete raw payload and signs the same original
subject, organisation, team and credential epoch. It shares only a request
already in flight, removes it on success/refusal/outage settlement and reads
again for a later arrival. Its documented freshness window is one bounded UOA
round trip. The invitation parser still validates the full pending list,
context, duplicate ids and target conflicts, preserving stable row/action keys
and existing 403/503 handling. No exception, persistent cache, target-org switch,
new endpoint, grant or identity copy is added. A new projector case verifies
concurrent coalescing and a post-settlement fresh read using pinned fake HTTP.

Designer `agent_tool_access_set` and `agent_tool_access_inspect` now use the
existing `resolveLiveActingMember` with original run proof. Bound organisation
role/team admission comes from current UOA entitlement; local role mirrors are
never consulted. Genuine local mode uses current organisation membership and
requires membership in the selected team. An organisation-owner label alone
does not admit the outsider fixture. Full shared MCP access is intersected
with current product project/channel memberships, so administrative management
reach cannot grant another person's private connection or an unjoined private
room's tools. All external authority reads precede grant transactions; the
transactional policy/grant writers are unchanged. No other Designer tool is
refactored in this correction.

The directly related protected-access PostgreSQL consumer already checks
demotion, foreign target, another user's connection, unjoined private room,
executor policy, successful grant/inspection and descriptor freshness. Its
missing selected-team fixture context/membership is supplied, with assertions
unchanged. Both affected PostgreSQL consumer fixtures retain rows on assertion
failure, log their stable ids, and disconnect; cleanup is success-only. No
existing failed database rows have been edited or deleted.

The existing four `live-acting-member` helper cases cover bound original/fresh
role, missing proof, revoked team, outage and refusal to read a local role
mirror; they are selected directly rather than duplicated. The managed fixture
also gains a no-selected-team/no-mutation refusal case. Shared scope matchers,
the `683`/`f71d01f50` local/current versus bound/admitted MCP role resolver,
and all original scope/refusal/managed protection assertions are preserved.

## Minimal verification selection

After source review/integration, a new exact freeze and fresh combined Maxis/
Fedora capacity, export an exclusive compatible migrated `DATABASE_URL`, UTC,
the hosted test encryption ring and bounded concurrency/heaps. First check the
generated client's schema fields read-only against the frozen source; run normal
`@nessie/api prisma:generate` only if that check shows incompatibility. This
owned tree already generated and verified the unchanged Prisma schema at
`68394420c3`; matching current fields require no repeated generation. This
never authorizes a database migration or reset. Then run only:

```sh
pnpm exec turbo run test:identity-ci-correction --filter=@nessie/runtime --filter=@nessie/worker --filter=@nessie/api --concurrency=1
pnpm exec turbo run typecheck --filter=@nessie/api --concurrency=1
```

The first task selects the runtime reader architecture/coalescing contracts;
the four failed worker unit files, four existing live-authority helper cases,
Designer DB consumer and related protected-access DB consumer; and the API
invitation projection, public-origin and managed lifecycle files. Normal
`^build` remains intact, including the changed worker's actual build through
the API dependency graph; no duplicate build is needed after that succeeds.
The API reader production change justifies the normal API production-source
typecheck with `^typecheck` intact. It does not typecheck API test fixtures.

Stop on the first concrete failure and retain fixture/log evidence. No old
89-case gate, broad suite, Admin/browser/native, held U3, call-start or blocked
UOA workflow is selected. The original 605/606 databases and SSH 55446/55456
remain preserved. The allocation used for the recorded run below is released;
another run requires a fresh parent allocation.

## Source review and checks

The changed production files and source-tree fixture/contracts pass scoped
ESLint (`--max-warnings 0`), as do the new invitation producer case and managed
route fixture. `git diff --check` passed. The shared MCP role resolver, generic
scope matcher and `/org/me` architecture assertion compare unchanged against
the exact base. No original assertion line is removed; source files remain
below 500 lines. At this source-check stage no compiler or test pass was claimed;
the later allocated results are recorded separately below.

An initial expanded lint invocation also included legacy `api/test` and
`worker/test` files outside both packages' declared `eslint src` lint scope.
It failed with 18 findings: seven deliberate raw-forwarded-header test payload
properties hit the production-header guard, and 11 existing long PostgreSQL
fixture/assertion lines hit max-len. All 18 exact lines were verified present
in `a484`; they are preserved without a blanket lint exception, guard change or
assertion rewrite. This expanded check is a retained failure, not a pass.

The failed expanded log `ci-correction-a484-scoped-lint.log` has SHA-256
`C6DB3822835F73D43EB1AD2F45EB8006492853F5FC74A25A7C524071107155EA`.
The unchanged-line comparison `ci-correction-a484-lint-baseline.json` has
SHA-256 `1B4B8C1090A31D5849EFE186E2DA34E1B66C8514445E2B5CCDB6D381D55F0B36`.
The complete source-check manifest `ci-correction-a484-source-checks.json`
has SHA-256 `758DAF3211D65DB39CDBA582E032A4CBD0785E6C1FF8E24DFD879AABD028B895`.
These artifacts are in the external directory below; no runtime allocation
was used or retained by these source checks.

## Original full CI logs

Artifacts are retained outside the checkout under
`C:/Users/ondre/.codex/audit-evidence/identity-readers-delivery-20261015/`.
All five SHA-256 values were independently checked against the complete files.

| Artifact | SHA-256 |
| --- | --- |
| `ci-38754282407-116489360338-complete.log` | `6D45F95FF11E56482DDD41D7BF42F4A576CCD1F326BB1961ECC4D7BD5BC69D4D` |
| `ci-38754282407-116489360571-complete.log` | `993AE0EFBA0DBC8649728F3B05AA1BA09C48B4C4E553C440425CF69E264B80FD` |
| `ci-38754282407-116489360380-complete.log` | `5200CF194ECAE68DC782669455F70B90A5D672BBE1BFEA4A089B2237CB9DC91E` |
| `ci-38754282407-116489360443-complete.log` | `D1A0C653F1367D4370666E7A501D8988ACBA28C6A6A92830D002D50988F6C182` |
| `ci-38754282407-116489360574-complete.log` | `FEBEEFEC0FBD7C0DCE89C4AFC4B2CA7BAEF75CF08511404839AA24838C0B9435` |

## Verified correction — 2026-10-15 UTC

Parent-reviewed source `f72373b7434ee0ba1093cee9ddef2f4a75049a1a`, tree
`b6e844b64101f384f4c6cf161e64c4984d41f4e2`, was clean and pushed before
execution and remained unchanged throughout. Maxis held the sole Nessie heavy
allocation. Commands used normal Turbo prerequisites, concurrency 1, 5120 MiB
heaps, UTC, exported isolated `DATABASE_URL` and the hosted test encryption ring.

Fresh read-only preflight through retained SSH 55456 found exactly 605 source
and database migrations: 0 missing, extra, checksum-different, unfinished or
duplicate rows, and 0 other sessions in `nessie_documents_delivery_20261015`
on Fedora's existing `liveness-pg`. The generated schema still matched the
accepted `683` artifact (`EA7936294290FD5B60B4D18BE099D8022BE11B3CA03D2451CF82FF3ED851BF40`)
with the required document fields. **Prisma generation was not repeated.** No
migration, reset, alternative database or manual fixture cleanup was used.

| Stage | Actual result |
| --- | --- |
| Fresh database compatibility/exclusivity | Exit 0; exact 605 and no other sessions. |
| `test:identity-ci-correction` on runtime, worker and API | Exit 0; `15:31:37.2653815Z`–`15:35:25.6375034Z`; Turbo 38/38 successful, 9 cached, 3m47.778s. |
| Normal API production-source `typecheck` | Exit 0; `15:36:01.1773696Z`–`15:39:21.9786536Z`; Turbo 36/36 successful, 9 cached, 3m20.201s, with `^typecheck` intact. |

The focused gate executed **63 tests: 63 passed, 0 failed, 0 skipped,
0 filtered**, with no test-name filter:

| Package | Actual tests | Duration |
| --- | --- | --- |
| Runtime | 5/5 passed: unchanged reader architecture guard and coalescing/freshness/refusal contracts | 2,220.4843ms |
| Worker | 32/32 passed: selected DeepCRM and managed-uninstall consumers, four live-authority contracts and both PostgreSQL consumers | 33,295.4574ms |
| API | 26/26 passed: invitation projection, origin/proxy/config and managed lifecycle contracts | 12,354.4906ms |

All 13 originally failing cases passed with their safeguards intact. The actual
protected-access PostgreSQL consumer took **3,544.9177ms**, preserving current
owner/demotion, foreign target, private/unjoined connector, executor and stale
descriptor checks. The actual Designer PostgreSQL consumer took **2,830.0802ms**,
preserving mixed-group refusal, successful owner grant/inspect/catalogue and
outsider refusal. The new concurrent invitation producer case and missing-team
uninstall refusal also passed. Original CI skips and the expanded lint failure
above retain their historical status; these scoped results do not relabel them.

The normal prerequisite graph performed an **actual changed-worker build**,
cache miss `c3cf2d8de082d69f`, using bounded `tsc -p tsconfig.build.json`
in this owned tree before worker/API consumers. No duplicate build ran. The
subsequent API check covers production `src/**/*.ts` and `src/**/*.d.ts`
with its dependency chain; it does not statically typecheck API test fixtures.
No old 89-case gate, broad suite, Admin/browser/native, call-start, held U3 or
blocked UOA workflow ran. HTTP/provider results use controlled test transports;
no live-provider claim is made.

Before editing this evidence, the parent received **ALL-CHILD release at
15:40:55.8926900Z**. Gate root 42600 and typecheck root 66792, recorded
PowerShell/pnpm/node/Turbo/cmd/compiler/conhost ancestry, PID creation times,
owned-path runtime/engine and concrete test-command scans, and recursive live
descendants had **remaining `[]`**. Initial and complete release captures are
retained. SSH 55446 (PID 35564) and 55456 (PID 50340) remained listening with
their original command lines. No allocation is retained. Both original 605/606
databases and prior failed fixtures/logs remain preserved; successful tests
used only their scoped fixture lifecycle. No server was started.

New artifacts in the same external evidence directory:

| Artifact | SHA-256 |
| --- | --- |
| `ci-correction-preflight-f72373b74.log` | `5A1B355A9DAF65C108ECD1708E0059058163AF6AC160538AFB6A0399000C0163` |
| `ci-correction-gate-f72373b74.log` | `2CDADB4BD341D7A531D1521649953E1E03C5AEFA11EDCF8924DC541485B3E68D` |
| `ci-correction-api-typecheck-f72373b74.log` | `4B2A01AF39B8F39ED7E6A2577A93D44296D5B08EB37E7AF3E3E917C1685CC6C8` |
| `ci-correction-release-f72373b74-complete.json` | `D798351C6C8F722472FBE0C19D6FE193BDF9355E2E8E3FA2B228704EB66B871E` |
| `ci-correction-run-f72373b74-summary.json` | `11B2ECD8F3CBAF180761DBACD0D5FF3C723613FE5DCE30D2A3F8C4F6FC0349DA` |

Evidence self-review matched every package total, the actual worker build and
production-source typecheck scope against the raw logs. Only this guide changes
after the runtime freeze; no production code, assertion, fixture or schema was
edited during verification. Full PR/CI delivery decisions remain with the parent.

## Canonical integration scope

The canonical integration branch also carries this correction. Its existing
`UoaDirectoryReadError` contract, live DeepWater admission, strict selected-team
and custom-origin fixtures, sibling-team refusal and conversational recovery
contract are retained. The Designer PostgreSQL consumer keeps both the original
same-team nonmember refusal and the canonical sibling-team refusal. Existing
canonical Turbo tasks remain unchanged beside the new focused task.

The 63-case and typecheck evidence above belongs to exact delivery source
`f72373b74`. It is not verification of the broader canonical tree. Combined
canonical verification and its worker build remain pending; the parent worktree
has no dependency installation and no runtime allocation was taken for this
source reconciliation.
