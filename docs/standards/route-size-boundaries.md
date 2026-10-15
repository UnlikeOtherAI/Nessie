# HTTP route responsibility and size boundaries

N-39's fifth delivery starts at fourth-delivery commit
`7df77e8567b657d4f01e440c10ae0f5502a4cf4b`, tree
`764f2e7d2095e7cefda39f423b9dad608c5e826d`. It refactors the current agent and
dashboard HTTP responsibilities and removes their unrestricted size exemptions.
The accepted Documents owner is already coherent and 376 physical lines; its
source remains byte-identical and only its stale exemption is removed.

All three named boundaries and the root lint policy follow the existing cap of
500 code lines, excluding blank/comment-only lines. New modules follow the same
rule. No limit is raised, no new exemption is added and other grandfathered debt
is retained. This change adds no capability or UI. Agents, Dashboards and
Documents remain the homes, with their existing actions and consumers unchanged.

## Responsibility and shared state

`agents.ts` preserves the existing registration order. Creation and cloning
belong to `agent-creation-routes.ts`; configuration, appearance, bindings and
activity each have their own named registrar. The private-count registrar
stays at its original position. Existing index, model catalogue, document,
deletion and specialist registrations remain in place.

The owning entrypoint constructs exactly one canonical knowledge-access object
and passes it unchanged to creation, configuration and cloning. Avatar
attachment admission has one owner, `agent-avatar-admission.ts`, shared by the
three existing callers. No provider, access cache or identity source is forked.

`dashboards.ts` keeps dashboard/widget mutations, reads, refresh and history.
Source ingestion/probing/credentials belong to `dashboard-sources-routes.ts`;
snapshots, embeds and grants belong to `dashboard-sharing-routes.ts`. Wire
validators move unchanged into `api/src/contracts/dashboards.ts`.

One `dashboard-route-context.ts` instance is created per registration and passed
to both child registrars. It owns the original request admission, live local
membership read, admitted role, selected-team/UOA authority forwarding, widget
lookup, replay-aware delta publication and safe error mapping. Its closures
retain the same `deps` object. Membership is still constructed per request;
there is no module-global actor, shared request authority or new cache.

`knowledge-base.ts` retains its accepted mutation boundary, revision/version
guards and lazy process-owned spreadsheet context. Its existing creation,
disclosure, space and page-read registrars and shared access instance remain
unchanged. Receipts, publication, CAS, moves and their tests are not reopened.
No held profile/avatar, Agent Store, grant/background or migration contract is
introduced by this extraction. Third/fourth delivery inputs are retained.

## Exact source evidence

The current base owns these direct registrations, not the old 56-route snapshot:

| Owning source | Direct methods/paths | Disposition |
| --- | --- | --- |
| Agents | 15 | Exact callbacks moved into responsibility owners |
| Dashboards | 27 | Exact callbacks moved or retained in the core owner |
| Knowledge mutations | 5 | Entire accepted source retained byte-for-byte |
| Total | 47 | Same method/path set and exact registration/callback source |

Existing child registrars are outside these direct counts; their calls and
ordering are compared too. The source-only command is:

```sh
node scripts/verify-route-boundary-extraction.mjs 7df77e8567b657d4f01e440c10ae0f5502a4cf4b --write
```

It parses syntax without a compiler program, compares all 47 complete
registration expressions and handler text, the 14 shared helper/schema
initializers, callback import bindings, expanded registration ordering, the
unchanged dashboard dependency type and shared context/provider wiring.
It also checks that request helpers remain inside their registration-owned
factory and that the knowledge source bytes match the base. The resulting
[source manifest](../testing/route-size-boundaries-source.json) records exact
base/tree and individual SHA-256 values. These are source-equivalence checks,
not a runtime pass or a general proof about unchanged service internals.

Self-review confirms moved callbacks retain the same imported functions/types,
selected-team/access checks, responses, errors and closure dependencies.
Source ingestion still receives the exact original egress policy, credential
provider and file service. Agent creation/configuration/clone still share the
canonical core writer. No canonical handler was copied from the older donor.
New production modules are at most 358 physical lines.

## Scoped verification

Static checks performed during assembly: source manifest comparison, changed
source/test/script ESLint, all four synthetic 501-code-line rejection checks,
actual root policy lint, whitespace and test discovery. All passed. The
discovery check covers the new API test through the ordinary render-free API
test glob. Root lint now includes the size-boundary regression script, which
also checks the actual lint policy; restoring a named exemption or raising the
cap breaks the negative checks.

After parent review/freeze and resource allocation, the minimal focused gate is:

```sh
pnpm exec turbo run test:route-size-boundaries --filter=@nessie/api --concurrency=1
```

It retains normal `^build`, uncached results and declared database/TZ/hosted
fixture-ring environment. It selects the new 42-endpoint registration/auth
barrier and per-request dashboard context tests, plus existing agent avatar,
selected-team binding and protected creation guard fixtures. These are Fastify
HTTP/in-memory regression cases; they do not claim PostgreSQL or browser
coverage. A changed API source typecheck must retain the normal `^typecheck`
chain. The root static regression command is `pnpm lint:size-boundaries`.

The original source checkpoint preceded runtime verification. The later attempt
and its failure are recorded below; it does not establish a route test pass.
The earlier 45-case route gate, API 36-task build, N-60/N-62 receipt and same-folder
gates are not repeated or reused as new-tree proof. Parent owns integration,
final exact-tree acceptance, PR and merge.

## Retained runtime failure and repair

On `4671d0d974861d0023cd4cc49ef0f3e4797aef7b`, the root static gate passed all
five cases. After one authorized Prisma generation, semantic client/schema
compatibility passed. Read-only database preflight found exactly 605 applied
migrations, no failed/extra/checksum-mismatched migrations and no other sessions.

The normal focused Turbo gate completed all 35 prerequisite build tasks with
zero cache hits. Its four test files then failed to load before any case body
executed: `packages/db/dist/index.js` requested
`lockKnowledgePageSourcePoliciesInTransaction`, absent from the restored
`dist/knowledge-embedding-source.js`. There were zero passing cases and zero
skips; the gate exited one. API production-source typecheck did not start.

The source helper contained the export. Its SHA-256 was
`e7d53517179c6cb4a9a4849f6b5eb055b72368556520c2145687fbe4e652c2db`,
matching the source fingerprint in `packages/db/tsconfig.build.tsbuildinfo`.
That metadata and the newly emitted index were timestamped 17:17 UTC, while
the helper JavaScript and declarations retained their 10:59 UTC timestamps.
The helper JavaScript hash was
`3e99952a83f64a23715008a62df0f4d44e56b333c1b93ac48fb025e6602b6e42`.

Read-only inspection of preserved Turbo archives established the artifact chain:
old cache `fa4aa3b9aebd7df7` (source `e939f37a43ae876a96528c90a01c46d643f8cc92`)
held that exact helper; new cache `a57c2b95527de969` (source `4671d0d97`)
held the same stale helper beside the new index. Neither archive included build
metadata. Restoring cached `dist/**` independently of the worktree's newer
incremental metadata explains the compiler's successful partial emission.

The narrow correction places DB build metadata at
`./dist/tsconfig.build.tsbuildinfo`, relative to `packages/db/tsconfig.build.json`.
It stays in the existing cached output and remains separate from the source-only
typecheck metadata. Normal compiler commands and Turbo prerequisite chains are
unchanged. The new metadata path was absent before correction. No cache, old
metadata or failed output was deleted, and no generated export was edited.
The repair source checkpoint `f485ff901950e4fec2ffabcaa6daa057ad6c1bd3`
preceded the allocated runtime confirmation below. The root five-case pass was
retained without repeating it; Prisma generation was not repeated.

Repair self-review and static checks passed: TypeScript configuration parsing
resolved the two distinct metadata paths without creating a compiler program;
the new path was absent and the old metadata remained present. Scoped ESLint,
whitespace checks and all 47 exact route/handler source comparisons passed.

Durable raw evidence is retained outside the worktree under
`C:/Users/ondre/.codex/audit-evidence/workflow-20261014/`. SHA-256 identifiers:

| Evidence file | SHA-256 |
| --- | --- |
| `4671d0d97-lint-size-boundaries.log` | `8b3e4e4c71dc4123bb7c88e274705b6ed2ffa02c26b056e50d98579a1819a441` |
| `4671d0d97-route-size-boundaries.log` | `e6dee4ed4d574dd4dd6b5bee122002f134d9827c75dd2ab62a9725e23794d0dc` |
| `4671d0d97-gates-release.json` | `67cbc694f9ca0a522da8673680c7bebbc41ae6ce1a82b05cc992b219f1ddd3df` |
| `4671d0d97-db-export-failure/manifest.json` | `02028de71709594a3024a6665ef07f3bca5a166b35a28ddb3cc3bc73d9628fef` |
| `4671d0d97-db-export-failure/cache-chain.json` | `d338adb62941700500549dcc00a5bdc47fb058590370303c265cae02798aadbb` |

The release record confirms all owned build/test descendants exited and both
preserved SSH tunnels remained unchanged. Archive copies, source/output snapshots
and original metadata remain available; the repair does not overwrite them.

## Verified repair consumers

The normal gates ran on Maxis against exact clean, pushed source
`f485ff901950e4fec2ffabcaa6daa057ad6c1bd3`, tree
`e209d98c1f2e69abe565a45e8132c71e8820ce00`, with concurrency one and 5120 MiB
compiler heaps. Unchanged generated/source schema hashes and the same isolated
605-migration database passed read-only preflight again; there were no other
sessions. These fixtures remain HTTP/in-memory coverage, not PostgreSQL mutation
or browser coverage.

- Normal `test:route-size-boundaries --filter=@nessie/api --concurrency=1`:
  **11 passed, zero failures, skips or cancellations**, across the four selected
  files. All 36 Turbo tasks passed (35 prerequisite builds), eight cached;
  Turbo duration 2m30.869s, test-runner duration 15924.6236ms.
- Then normal `typecheck --filter=@nessie/api --concurrency=1`:
  **36/36 tasks passed**, zero cached, duration 5m57.069s. The API task used
  `tsc --noEmit -p tsconfig.json`, including production `src` only, with the
  normal `^typecheck` dependency chain.

The ordinary DB build missed cache and created `9b6b296ca0881617` without a
separate repair build. Its archive contains the index, helper JavaScript,
declarations and new `dist/tsconfig.build.tsbuildinfo`; all four archived byte
hashes match their actual outputs. The helper's metadata fingerprint matches
the unchanged source, and both emitted JavaScript and declarations export
`lockKnowledgePageSourcePoliciesInTransaction`. The real route consumers loaded
those outputs successfully. The old root metadata remains byte-identical.

The final post-harness ALL-CHILD release at 17:43:42 UTC compared 251 observed
root/recursive descendant records by PID and exact creation time. No owned
descendant, harness or concrete compiler/engine/wrapper remained. Both original
SSH tunnels and listeners were preserved, with port 55452 still closed. The
earlier prerelease, taken while the harness's console exited, remains preserved;
the final record confirms that console and the ephemeral inspector processes
also exited. No runtime allocation is retained.

Additional evidence under the same external directory:

| Evidence file | SHA-256 |
| --- | --- |
| `f485ff901-database-prerequisites.json` | `7ebcc8876feb4b2b59d383d54bb29e672a68a54fd6c9ca3d60e3e68177b9b789` |
| `f485ff901-route-size-boundaries.log` | `1271fc2f092fc0cf5b9bb759ed170d5e8484c3a9e81199bc2554682cfe560312` |
| `f485ff901-api-typecheck.log` | `80d74a25bc740b584ac5b92c848a2bc072db451cfea9bd809c189ab6caea7e84` |
| `f485ff901-db-cache-repair/manifest.json` | `c52ba5af0905b1255810b202f3a0761a0216aa2d8082c15345c4e44e143a9f41` |
| `f485ff901-all-child-release.json` | `33e135126c768053da06d2c526f3f1c664acb4dc50e30f1dbd286a4e22dc8c5a` |

This evidence update changes documentation only after release. No further
build, typecheck, test, generation, database mutation, browser, native, provider
or UOA execution is included or claimed.
