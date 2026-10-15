# HTTP route responsibility and size boundaries

The agent, dashboard and knowledge HTTP entrypoints retain their public
registration functions and existing endpoints. Their implementations now have
explicit responsibility owners instead of unrestricted `max-lines` exemptions.
Every module follows the existing 500 code-line rule, excluding blank and
comment-only lines. The root `eslint.config.js` follows that same rule. No limit
was raised and no new exception was added; unrelated grandfathered debt remains
outside this refactor.

## Responsibility owners

`agents.ts` composes creation/clone, configuration, appearance, binding and
activity registrations. Creation and configuration receive the same canonical
knowledge access instance for agent core documents. Avatar attachment admission
has one implementation shared by creation, configuration and appearance.
Existing document, delete, specialist, index and model-catalog registrars remain
in the composition.

`dashboards.ts` owns dashboard and widget mutation/read flows. Source ingestion
and credentials belong to `dashboard-sources-routes.ts`; snapshot/embed and
sharing operations belong to `dashboard-sharing-routes.ts`. The shared request
context owns live actor admission, selected-team membership, widget lookup,
delta publication and safe error mapping. All registrars receive that same
context, and the wire validators live in the dashboard contract module.

`knowledge-base.ts` composes spaces, page edits and version history, and retains
search. Every registration receives the same provider/access instance. History
owns the existing lazy spreadsheet restore context and reuses the process-owned
context when supplied. Creation receipts remain on the canonical transaction
path; publication and move revision/version guards are unchanged.

The product homes and doorways remain Agents, Dashboards and Documents. This
change adds no screen, control or alternate authorization path.

## Verification

`pnpm lint:size-boundaries` rejects a synthetic 501-code-line source at each of
the three former exemptions and at the lint policy itself. It also runs inside
root lint, so restoring an unrestricted exemption or raising the cap fails CI.

The source audit compared all 56 owned method/path pairs and exact handler
bodies against the pre-refactor registration modules. They are identical.
Changed-source ESLint, whitespace and test discovery pass; new route modules
have at most 338 physical lines. The root configuration's cap is enforced by
the same code-line measurement as TypeScript modules.

The focused API gate is:

```sh
pnpm exec turbo run test:route-size-boundaries --filter=@nessie/api --concurrency=1
```

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the documented hosted
fixture encryption ring. The task retains dependency builds and does not cache
database results. It covers the 56-endpoint registration/authentication barrier,
agent avatar/binding/creation guards, knowledge access/shares/history, durable
creation receipts and guarded publication/moves.

At frozen `9b2977ae8`, the API dependency build passed 36/36 on Windows Maxis
(one compiler, 5 GiB heap). The uncached route gate passed 45/45 with no skips
against the exclusive Fedora database; all 35 prerequisite builds were cached.
Its registration case exercised all 56 owned endpoints and authentication before
database access. The cap regression passed 4/4; changed-source ESLint, markdown,
whitespace and test discovery passed. Unchanged worker, knowledge-package,
native and browser suites were not rerun for this refactor.

Delivery-branch evidence below belongs to frozen467 and correctionf485. It does not establish verification of the broader canonical tree.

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

## Canonical source reconciliation

The subsequent canonical integration takes the delivery branch's separate
private-count and clone registration functions, retaining the original agent
registration order and the one shared knowledge access instance. A read-only
TypeScript syntax/AST comparison confirms all 56 canonical method/path pairs
and complete handler token sequences are unchanged. The agent composition
matches delivery `f485ff901`; no compiler program or runtime gate ran for this
comparison.

The canonical branch retains its typed Fastify dashboard context, source-notes
owner, wider Knowledge routes and all later handler contracts. Eight dashboard
and Knowledge source files were independently compared and left unchanged.
The delivery branch's current-role/selected-team/revocation regression and
actual-root-lint-policy regression are integrated alongside the canonical
56-endpoint authentication case; the endpoint list is not narrowed to 42.
The delivery manifest and extraction checker remain on that preserved branch
because their 47-source-registration baseline describes that exact delivery
tree, not the canonical tree. No passing delivery result is relabelled as a
canonical result. The new canonical regression assembly and broader combined
runtime verification remain pending.
