# Connector descriptor delivery — N-37

This source-only delivery starts from reviewed main
`7951897749ead23e79833cfa56e5cf9d60d0e5fe`. It extracts only the accepted
descriptor refactor from canonical `b7bee325b7e530bf439ceefa2b0b1249bf943a29`
(original checkpoint `c6d75b46791e9d0409d577684aed48b355df89bb`).

## Exact source boundary

The six production paths are:

- `packages/mcp-manage/src/mcp-registry-descriptor.ts`: shared persisted-row
  name/fingerprint adapter, exact canonical blob
  `fce4e65ff408acbd5a2ac9f6a7b4e191c928516c`.
- `packages/mcp-manage/src/index.ts`: export only that new module.
- `api/src/services/app-connection-request-presenter.ts`: replace local
  conversions while retaining its existing recovery signature and reads.
- `packages/mcp-manage/src/apps/app-agent-access.ts`: delegate conversion while
  retaining null-name handling and existing scope/access decisions.
- `packages/mcp-manage/src/agent-tool-policy-registry.ts`: delegate conversion
  inside the existing grant writer; preserve its transaction and lock structure.
- `worker/src/run/mcp-registry-row.ts`: retain worker exports as shared-name
  alias and fingerprint adapter; keep its registry selection and scope checks.

The three package manifests and `turbo.json` add `test:registry-descriptor`.
`packages/mcp-manage/test/mcp-registry-descriptor.test.ts` adds compatibility
coverage; `api/test/app-connection-request-presenter.test.ts` strengthens the
existing ready/denied case with configured-name precedence and stale consent.
This guide and `docs/testing/focused-gates.md` are the only documentation paths.

## Compatibility and self-review

A nonempty configured name wins exactly as stored, including whitespace,
namespaces and Unicode. Otherwise the existing last-colon suffix is used;
missing/empty suffixes remain null. Array/scalar/null transport configuration
does not supply a configured name. Existing callers retain their null-name
denial/error behavior; the helper does not manufacture a name.

Fingerprints still use the unchanged canonical fingerprint primitive and only
the persisted namespaced `mcpToolDescriptorAnnotations`, description, input
schema, resolved name and output schema. Other registry facts remain outside
the digest. Existing consent is compatible; changed descriptors still invalidate
old grants. Null/absent output and malformed historic annotations retain their
existing canonical treatment. No authorization rule, schema, grant migration,
UOA contract, entitlement or recovery behavior is introduced.

The fingerprint, registry projection and access primitives remain main-identical
(blobs `407520cc6a05979207e27b6a57a052e21ceb269c`,
`a722cd23a6baf8d948e575bc12c281cc7d555bf5` and
`536f46ac3e7c6bd26c748b58f885012a70ed6af9`). The presenter keeps main's
three-argument signature and recovery invocation; the policy writer keeps its
root-client transaction and advisory/product lock ordering. Canonical
`prepareAppConnectionPresenterRead`, `entitlementDeps`,
`setAgentToolPoliciesForRegistryEntriesInTransaction` and the separate
`agent-tool-catalog-access` export are excluded.

The existing owning surfaces and doorways remain the Apps detail access tab,
conversation request card, protected tool grant controls and worker tool
availability. Their decisions now derive descriptor authority through one
adapter. This refactor introduces no UI or new capability.

Source review verified the exact helper and primitive blobs and compared the
unchanged reader/transaction/scope suffixes with main. Targeted ESLint on the
six production files and two changed test files passed. Diff checks and package
JSON/task-selection inspection are static checks; none constitute a test pass.

## Proposed acceptance — UNRUN

After parent review/integration/freeze and a fresh sole runtime allocation,
export the appropriate dedicated migrated `DATABASE_URL`, UTC and hosted test
encryption ring. Use normal serialized Prisma generation only if required by
the existing prerequisite contract, never as an unallocated repair. Keep normal
Turbo prerequisites/cache behavior and the 5 GiB compiler heap bound.

```sh
pnpm exec turbo run test:registry-descriptor --filter=@nessie/mcp-manage --filter=@nessie/api --filter=@nessie/worker --concurrency=1
```

The focused task keeps `^build` and disables test-result caching. MCP-manage
selects the new descriptor cases and existing
`app-agent-access-explicit-grant.test.ts`; API selects
`app-connection-request-presenter.test.ts` and `protected-mcp-tool-grants.test.ts`;
worker selects `src/run/mcp-toolset.test.ts`. These are controlled fixtures,
including the existing worker stale-grant/fresh-dispatch refusals and protected
grant creation/tombstone/backfill checks. They are not live provider, UOA or
database-integration evidence merely because a database URL is exported.

Changed-source acceptance may then use normal serial API/worker typechecks:

```sh
pnpm exec turbo run typecheck --filter=@nessie/api --filter=@nessie/worker --concurrency=1
```

Worker source changed, so its built `dist` must be refreshed before delivery or
embedded-worker use. Confirm the normal test prerequisite `@nessie/worker#build`
ran or replayed the matching build through the API dependency closure. If that
build was not satisfied, separately allocate the normal scoped worker build;
do not bypass dependencies or silently treat source edits as a running worker.

All tests, typechecks, builds (including the required worker build), generation,
install, database, server, browser, native and provider verification are **UNRUN**
in this source-only phase. No runtime allocation was used. Prior delivery
branches, failure logs, generated-client backup and tunnels remain preserved.
