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
unchanged. The new metadata path was absent before correction; the next normal
build must establish it. No cache, old metadata or failed output was deleted,
and no generated export was edited. Runtime confirmation remains pending: rerun
only the failed normal four-file gate, then API production-source typecheck if
the gate passes, after review and resource allocation. Retain the root five-case
pass without repeating it. No new compiler, generator or runtime ran for this
repair checkpoint.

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
