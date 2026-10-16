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
old grants. Absent output and explicit null retain distinct legacy digests;
malformed historic annotations retain their existing canonical treatment.
No authorization rule, schema, grant migration,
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

## First allocated acceptance — stopped on failure

The 2026-10-16 Maxis Windows allocation used frozen source
`84192ee6bd93053dcd07c072701c78dc749af984`, tree
`54e0a82ea2a0627374b564bf371c37942ba11801`, unchanged throughout. An initial
preflight stopped before either command because approved database configuration
was unavailable locally. The parent then narrowly authorized the established
read-only credential retrieval; the isolated existing database was validated and
its matching admin URL and test encryption ring were kept in process environment
only. No credential was logged or persisted; no database mutation occurred.

The exact proposed three-package test command ran once, with normal prerequisites,
UTC, serial concurrency and the 5120 MiB compiler bound. It exited **1** after
**4m44s**, with **33 successful Turbo tasks of 35, two cached**. MCP-manage's
build actually compiled after cache miss `160fcdf4b9b920ee`. Its selected suite
ran **11 tests: 10 passed, one failed, zero skipped/cancelled**, 20,927.2916 ms.

The failed new test, `historic malformed metadata and absent output preserve
empty-annotation consent`, incorrectly expects an undefined output schema to
equal the fingerprint of an explicit null output schema. The unchanged legacy
primitive omits undefined object properties while retaining explicit null, so
those descriptors have distinct fingerprints. The row adapter still forwards
the output schema unchanged. The failure was preserved; no production or test
fix, generation, cache bypass or rerun occurred within this allocation.

API and worker selected tests and the worker build were **not reached**; their
log sections are absent. The conditional API/worker typecheck never started.
The changed-worker build requirement and full focused acceptance remain unmet.
Correcting the fixture must preserve the existing absent-versus-null distinction
and needs parent source review before a separately allocated retry.

Evidence remains outside the checkout in
`C:/Users/ondre/.codex/audit-evidence/descriptor-delivery-20261016/`:

- `gate-84192ee6b-tests.log`: 19,616 bytes; SHA-256
  `3718aa508f93f73fbbd32a112015313efbd16434f0bd5234aa30cd0c852a39d7`.
- `gate-84192ee6b-tests.result.json`: 72 bytes; SHA-256
  `9af9e56e00d301adab2c613d8ed4e3886f2646013562537929501f191f8ae31a`.
- `gate-84192ee6b-release.json`: 1,233 bytes; SHA-256
  `78f06b37f3938418f0e4a9210266e9d3db925a8c675befa2b84a497ba5021bfa`.

`gate-84192ee6b-artifacts.manifest.json` records all eight raw artifact sizes and
hashes, including preflight pause, baseline, runner and observed PID/parent/
creation identities. At 00:06:56.4073699 UTC all 16 observed identities had
exited: zero owned roots/wrappers, observed or recursive descendants, new engines
or owned listeners remained; the transient follow-up was also empty. Original
SSH 35564/50340 retained their creation identities and 55446/55456 listeners.
The parent received explicit all-child release before this documentation-only
update on a separate evidence branch. The tested frozen source was `84192ee6b`.

## Corrected source candidate — before retry

After release, separate source-only authorization brought the failure evidence
onto the delivery branch and corrected only the new descriptor test and this
guide. The malformed-metadata matrix now checks absent output and explicit null
separately against fixed independent legacy digests. It also explicitly asserts
that the adapter's two fingerprints differ. Existing configured-name,
namespaced-annotation and stale-grant assertions remain intact. All six
production blobs remain identical to `84192ee6b`; output schema is not normalized.

The original failed test, logs and release evidence remain preserved, including
the separate `2e79aa431` evidence branch. At this source-only checkpoint, tests,
typechecks and the required worker build remained **UNRUN**. Parent review and
a separately frozen revision/fresh-capacity allocation must precede a retry.
No test, compiler, build, install, generation, database, server, provider or
browser operation ran during this correction.

## Corrected allocation — focused acceptance passed

The next sole Maxis Windows allocation froze
`66e4118dd32ff47928c7bc089940d3c36d78dc84`, tree
`3d5b5bb1ab883321992f62212738a2490a0afc6d`. Tracked source stayed unchanged
throughout both exact commands above. The existing isolated boundary database
configuration and matching admin URL were supplied only in process environment
using the narrowly authorized read-only credential lookup, together with UTC,
the hosted test encryption ring, serial concurrency and max 5120 MiB heap.
Existing dependencies/generated client and normal Turbo chains/cache were used.

| Allocated gate | Result | Turbo tasks/cache | Elapsed |
| --- | --- | --- | --- |
| Three-package `test:registry-descriptor` | MCP-manage 11, API 11, worker 25 passed; zero failed/skipped/cancelled | 38/38 successful, 32 cached | 1m19.7s |
| API/worker `typecheck` | Exit 0 | 36/36 successful, four cached | 5m37.44s |

Runner durations were MCP-manage 6,869.3871 ms, API 7,218.2972 ms and worker
4,063.0038 ms. All 47 controlled tests passed, including the corrected distinct
absent/null consent matrix, requester-safe card readiness/stale consent,
protected grant creation/tombstones and worker stale/fresh-dispatch denial.

The required worker build **actually compiled** through the normal API test
`^build` graph after cache miss `3aaf58f563569f01`; no separate worker build ran.
MCP-manage built at `7080546ff06f8f98`. Source typechecks actually executed after
cache misses: MCP-manage `fb2cdd36a3554beb`, worker `a99e7c6bb93bc06a` and API
`76cbfc7182b5c3b9`. These passes cover the frozen delivery source and selected
controlled fixtures, not live database integration, UOA/provider calls, browser
flows, production deployment or the broader canonical branch.

New artifacts preserve the first failure intact in the same external area:

- `gate-66e4118dd-tests.log`: 24,133 bytes; SHA-256
  `7288b8e1ccd7ec18524c9d4371dbd9b3b012cdf51dd546e97bda8bd3d7bd7f09`.
- `gate-66e4118dd-typecheck.log`: 16,097 bytes; SHA-256
  `d400eee0d531549fcbee8a8951a4e017d22f2d61b758b7d5c71d9b678d5a8315`.
- `gate-66e4118dd-release.json`: 1,297 bytes; SHA-256
  `a5f7a3d47b0439024215093b65f93c2ac8167ea94aacced8517119b665218c90`.

`gate-66e4118dd-artifacts.manifest.json` lists all nine artifact sizes/hashes,
including exit results and PID/parent/creation baselines and observations. At
00:22:23.5285702 UTC on 2026-10-16 all 26 observed identities had exited: zero
owned roots/wrappers, observed or recursive descendants, new engines or owned
listeners remained. The 00:22:40.1671786 UTC follow-up was also empty. Original
SSH 35564/50340 retained their creation identities and 55446/55456 listeners.
The parent received explicit all-child release before this guide-only edit on
a separate evidence branch; the delivery branch stays frozen at `66e4118dd`.
No install, generation, migration, database cleanup, extra suite, browser,
native or provider work ran during this allocation.

## PR delivery — merged and production-confirmed

[PR1356](https://github.com/UnlikeOtherAI/Nessie/pull/1356) merged at
2026-10-16 00:53:22 UTC as `38f67cb479a709b99fd1b35eb62aa9159382b82a`.
All twelve current-head required checks passed on the accepted
`66e4118dd32ff47928c7bc089940d3c36d78dc84` / tree
`3d5b5bb1ab883321992f62212738a2490a0afc6d` before the same-turn merge.
Parent delivery CI `38829377066` succeeded, including all eight test legs and
its actual aggregate Test `116751687841`; Desktop `38829377070` also succeeded.
The owner run sharing the source SHA was not used as substitute Test evidence.

Parent fetched exact `origin/main` at the merge SHA and verified ancestry.
At merge, main CI `38832052892` was in progress and automatic Deploy
`38832052742` was queued. The automatic Deploy subsequently succeeded.
Actual admin `116752871873`, web `116752871910` and app `116752871930`
publication jobs and their `Publish verified CI image` steps all succeeded;
the app step ended at 00:57:04 UTC and its job at 00:57:06 UTC.
Actual Hetzner job `116753884343` explicitly deployed the exact merge
`38f67cb479a709b99fd1b35eb62aa9159382b82a`. Its `Deploy prebuilt images`
step succeeded at 01:00:56 UTC and the job at 01:00:59 UTC.
Parent fetched exact `origin/main` at 01:03 UTC and verified deployed ancestry.
All three publications, actual deployment and overall workflow success are
confirmed. No further main-CI or completed-deployment polling is needed.
No delivery-head push, repeated local gate, new allocation or manual workflow
action was needed. N-37 remains open pending issue-level reconciliation.
