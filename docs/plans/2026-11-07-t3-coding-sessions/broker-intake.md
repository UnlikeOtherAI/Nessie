# T3 broker intake checkpoint

This source tranche implements authenticated receipt reconciliation, bounded
delivery expiry, source-unavailable intake and source-generation locking. It
does not bind `T3CatalogPublicationPort`, admit a physical root or establish
original-human continuity. PostgreSQL and HTTP fixtures are authored;
qualification needs the coordinator's serial resource window.

## Canonical operations

These are machine-only operations under existing daemon connection admission.
The production daemon registrar installs both routes with the existing global
daemon rate-limit bucket and a 16 KiB body ceiling. Neither is an environment
login route or an original T3 RPC handler.

| Operation | Input and authority | Finite result and recovery |
| --- | --- | --- |
| `t3.receipt.reconcile` | `recordT3ExecutorReceipt(prisma, input, now)`, POST `/api/executor-daemon/t3/receipt`. Domain `nessie.executor.daemon.t3_receipt.v1`. Exact executor/environment/command/correlation IDs, decimal connection epoch and relay ordinal, runtime generation, observed timestamp and evidence. | Command ID, state, source sequence, provider observation reference and rejection code. Same-attempt retry returns retained evidence; conflicting evidence fails. |
| `t3.catalog.unavailable` | `recordT3SourceUnavailable(prisma, input, now)`, POST `/api/executor-daemon/t3/source-unavailable`. Domain `nessie.executor.daemon.t3_catalog.v1`. Exact admitted executor/environment/physical root and current capture generation. | Unavailable state. Retry preserves rows, aliases, watermarks and tombstones. A stale generation cannot invalidate a newer capture. This operation cannot restore readiness. |
| Delivery expiry | Internal `expireT3Deliveries(prisma, executorId, limit, now)`, 1–500 rows per transaction. | Expired count and `mayHaveMore`. Erases due ciphertext. An offered unresolved attempt becomes unknown; committed evidence survives. Scheduler binding remains pending. |

Every intake uses the paired Ed25519 machine key and current connection epoch
through `authorizeExecutorDaemonControlCall`. Browser read permission, a copied
actor context or an arbitrary callback cannot publish a receipt. Receipt intake
requires an existing server-offered delivery with the same command, attempt,
epoch, generation and ordinal; it creates no receipt or delivery. Expired
attempts require a fresh admitted reconciliation delivery. Pending/failed vault
persistence cannot become admitted/provider-observed evidence.

The executor connection lock precedes the command-receipt row lock. Concurrent
retries preserve immutable sequence/provider/rejection evidence and cannot
downgrade stronger observations. Intake clears the accepted attempt's encrypted
spool material, not canonical Security records. It stores no transcript or
human identity data. These fixtures do not certify actual engine execution.

WebMCP and internal/external MCP consumers must use the canonical admitted
command/read services, preserve command IDs and return these receipt states.
They must not expose machine-signing intake as a person or agent tool. There
are no streams or unbounded history results here. Human-facing receipt reads
and tool registration still depend on the gateway and authority owners.

## Catalog transaction boundary

`lockT3Source` locks the environment then physical root. Source attachment,
hydration, advancement and final publication must all hold these locks, including
first insertion. `advanceT3Capture` compares the expected generation and clears
readiness/hydration without deleting unseen identities or aliases. Existing
database triggers remain an independent constraint.

`inspectT3SourceCurrentness` is an internal metadata predicate. It checks root
availability/completion and every nondeleted source's current generation,
hydration, digest, watermark and history-ready state. It always reports
`catalogOrder: required_unbound`: current models do not store original grouping
and order. It is not a user-facing list and grants no read permission.
No `session_id ASC`, timestamp sort or native list substitutes for the original
T3 catalog. Archived, nested, empty and old sessions remain owed.

## Missing integration contracts

1. The physical producer and original-human owner must supply canonical,
   purpose-bound **publish** admission for the exact executor, root, environment,
   capture generation and source identities. Read admission remains distinct.
   Existing mappings, local capture receipts and signed daemon messages cannot
   create original-human continuity or certify publication completeness.
2. `T3CatalogPublicationPort.publishLocalCapture` carries only source, generation,
   watermark and local catalog reference, and has no call site. Its producer
   must expose bounded complete ordered metadata pages through the held capture,
   preserving original grouping and explicit filter state. The API cannot
   dereference an executor-local filesystem reference.
3. The schema owner must add publication state and ordered membership. Publication
   needs immutable executor/environment/physical-root/generation, original catalog
   selection key, source watermark, snapshot digest, next page ordinal and final
   count. Each page receipt needs publication identity, ordinal, digest, first
   row ordinal and count. Membership needs exact original thread ID, original
   group path and group/row ordinals. Order comes from the original source/reducer
   at the common watermark, never inferred from IDs. Store metadata only.
   Duplicate pages must match their digest; omissions never imply deletion.
4. Final publication must lock the source and recheck canonical publish admission,
   generation and all pages/mappings before atomically publishing completion.
   Lost authority, conflicting roots, changed watermarks or an incomplete page
   chain retain the prior catalog with explicit stale state. Tombstones stay
   immutable; native aliases remain links with independent access checks.
5. Command admission/offer and the expiry scheduler need the canonical gateway/
   runtime owner. Intake never offers another command, refreshes human authority,
   elects a writer or renews native custody.

The coordinator owns additive migration serialization. This tranche changes no
Prisma model, migration, executor pin, source reader, environment auth route,
gateway codec, UI or personal provider/session. T03C draft `04000` is not silently
imported as a prerequisite.

## Verification and registration

The [focused gate](../../testing/focused-gates/t3-sessions.md#broker-intake)
requires an isolated migrated database. Fixtures exercise real Prisma transactions,
Ed25519 signatures and the production registrar through Fastify injection.
They do not establish retained-source, UOA, signed-runtime, provider, UI, WebMCP
or MCP acceptance. The pending manual journey needs an actual admitted executor,
a disposable coding command, lost receipt/reconnect, denied/read-only publication
and exact ordered retained-catalog comparison through Nessie's entry points.

Shared hunks for integration: two signature domains in `executor-daemon-proof.ts`,
four exports in `index.ts`, one daemon registrar call, two rate-limit paths,
package test scripts and one Turbo task. These hunks authorize no heavy or native
work. The AGENTS signpost and focused-gate entry describe this boundary only.
