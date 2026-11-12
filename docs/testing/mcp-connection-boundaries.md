# MCP connection boundaries

Apps → app detail → Connect / Refresh capabilities owns outbound connections.
Advanced → Tools owns tool review. Settings → Security → Programs owns inbound
connections and the approval screen. These existing buttons remain the doorways;
this change adds no keyboard-only action or new UI surface.

## Contracts

- Protected-resource metadata must name the requested canonical MCP endpoint.
  Authorization-server metadata must match the discovered issuer. An endpoint
  cannot authorize a different resource or invent a trusted proxy mapping.
- Registry list and review services take the original `AuthorizedActionContext`.
  `mcpRegistryVisibilityWhere` applies one selected-team/parent-instance rule to
  ordinary reads, management reads and review mutations, including owners.
  A mixed authorized/unauthorized review batch rolls back as a whole.
- Discovery-learned authentication is stored in `McpServerInstance.discoveredAuth`,
  bound to the connection transport, encrypted transport reference and declared
  catalog configuration. A changed binding invalidates it. Probes, calls, OAuth
  start and credential setters use `connectionAuth`. Account tool descriptors
  and capability snapshots stay on the connection. Only the separate privileged
  public-capture workflow may update public catalog evidence.
- `transportSecretRef` points to an encrypted bundle owned by one organization,
  instance and displayed destination. All headers, URL query/userinfo/fragments,
  process arguments/environment and unknown transport fields are private.
  The API uses an explicit field presenter; neither private configuration nor
  its secret reference is returned. Probes and dispatch resolve the same bundle.
  Validated first-party organisation labels and choices remain readable; the
  existing selection action can update them without changing the bound endpoint.
  Saving a private OAuth client replaces its encrypted transport bundle in the
  same transaction, preserving existing private transport fields.
- Code claim, authority admission, credential insertion, request linkage and
  additional-team placement commit together. An authority outage or transaction
  failure leaves the code retryable. Exchange and refresh receive the API-owned
  authorizer with its assurance resolver. No global resolver is installed.
- Bound personal-instance creation consumes the original admitted human
  authority. It never requires a local UOA membership mirror. MCP team labels
  are read from UOA in deduplicated batches of at most 50 per request; no labels
  are persisted, and a directory failure never falls back to a mirror.
- Operational tool discovery uses bounded complete cursor traversal. A failed,
  repeated or oversized later page cannot replace the cache or trigger a
  disappearance projection. Typed authentication failures retain their status.
  Basic authentication uses the same applicator for probes and calls.

## Migration and rollout

Apply `20261112000100_mcp_connection_private_metadata` with Prisma's normal
migration runner. With built workspace dependencies, run
`pnpm --filter @nessie/api exec tsx scripts/protect-mcp-transports.ts` using the
deployment's existing database and encryption-key-ring environment. The command
prints counts only. It walks 100 rows at a time, locks each row, and commits the
encrypted secret and redacted placement together. Repeating it is safe. Keep
the existing key ring; do not generate a new key to migrate existing data.
The presenter protects reads before migration, but existing plaintext at rest
is not removed until this command has completed. Test the command and encrypted
probe/call round-trip before production rollout. No production migration has
been performed by this implementation task.

Historical global `purposeDescriptor` candidates and discovery-changed
authentication have no provenance flag proving which connection supplied them.
Do not copy them into every tenant or delete them indiscriminately. Before
rollout, inventory global candidates and compare their material to independently
captured canonical unauthenticated public evidence. Quarantine or replace only
confirmed account-derived entries through the privileged catalog workflow.
This historical-data review remains an explicit deployment task.

## Focused verification

On Maxis, install the pinned dependencies, initialize `executor/`, generate the
Prisma client and migrate a dedicated test database. Export `DATABASE_URL`,
`TZ=UTC` and the hosted test encryption ring for the Turbo run. Do not run these
package suites directly against stale workspace declarations.

Run `pnpm exec turbo run lint typecheck build --filter=@nessie/mcp-client
--filter=@nessie/mcp-manage --filter=@nessie/api --filter=@nessie/worker
--concurrency=2`, then `pnpm exec turbo run test --filter=@nessie/mcp-client
--filter=@nessie/mcp-manage --filter=@nessie/api --filter=@nessie/worker
--concurrency=2`. The ordinary test task retains worker-before-API ordering.
Run the applicable root lint gates, the migration upgrade-path check and
`pnpm lint:translations` before integration. Rebuild the changed worker for any
dev API used for manual verification. No native source, packaging or toolchain
was edited. Resolve the native dependency filter before deciding whether these
shared-package edits require native checks; no native work ran on Minis.

Connection-capture fixtures model current local authority and verify that
private counts, templates and tool descriptors stay on their instance. Public
catalog health and purpose metadata remain unchanged. OAuth discovery fixtures
declare the exact issuer, and installation checks preserve the generated
instance ID used to bind encrypted transport data. The owned-catalog database
suite requires a dedicated database whose name includes `catalog`, `test` or
`ci`; keep its safeguard and run ordinary local Turbo tests with `--force`.

Relevant regression files:

- `mcp-client/test/{complete-listings,http}.test.ts`: complete operational
  discovery, page reorder, failed refresh and retention of the complete cache.
- `mcp-manage/test/{oauth-discovery,app-connect,connection-private-metadata,
  tool-review,mcp-instances,mcp-oauth-dynamic,instance-selected-team}.test.ts`:
  resource/issuer binding, private auth, transport ownership and Basic parity.
- `api/test/mcp-{registry-private,oauth-atomic,oauth-authorization,
  oauth-multi-team}-postgres.test.ts`: selected-team reads, mixed review batches,
  migration, rollback, concurrent exchange and credential rotation.
- `api/test/mcp-team-labels.test.ts`: absent mirrors, live rename and refusal to
  substitute a foreign organization label.

Use the real app with two teams and two personal connections. As a member and
as an owner, switch teams and inspect Advanced → Tools; try review and a mixed
unauthorized batch through the API. In Apps, connect a Basic fixture, refresh a
paginated server, reorder pages and fail page two; confirm no still-present
tool is removed. Use Connect with adversarial metadata and then a valid OAuth
fixture. Inspect list/detail/test/refresh responses for synthetic custom-header
and query secrets. In Security → Programs, approve multiple UOA teams with
absent local memberships, exchange/refresh with real fixture custody, inject an
authority outage, retry the same code and observe a UOA team rename.

The candidate commit is not verified by this guide. Record the actual host,
revision, commands, database checks and browser outcomes in the integration
report. HTTP-level injected assurance custody and the browser journeys remain
required even when the service-level PostgreSQL tests pass.
