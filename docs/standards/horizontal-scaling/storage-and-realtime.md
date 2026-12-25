# Horizontal scaling: storage and realtime

**Scope:** Multi-replica storage/execution invariants (Invariant 7), advisory-locked realtime ordering & replay (Invariant 9), blue-green schema/payload compatibility, and replica-local inference sockets.
**Related:** [overview.md](overview.md) · [work-durability.md](work-durability.md).

## 7. No local disk beyond per-request scratch

Three single-host capabilities are defined in `packages/config/src/local-only.ts` and **refused outside `local` mode** (each refusal names setting, mode, and replacement):

| Capability | Enforcement chokepoint | Behavior outside `local` |
|---|---|---|
| `NESSIE_STORAGE_PROVIDER=filesystem` (default) | `loadConfig` (`packages/config/src/index.ts`) | Boot-fatal on API and worker → require `s3` (MinIO/S3). |
| `docker` execution provider | `worker/src/control/execution/providers.ts` | Provision throws; probe reports `available: false`. **Terminate stays allowed** to drain existing containers, but `No such container` returns `unverified` (`failed` + `EXECUTION_TERMINATE_UNVERIFIED`, keeping container ID & runner) rather than `terminated`. (`gcloud` returns `terminated` globally.) |
| `file_read` / `file_write` / `file_glob` builtins | `worker/src/run/sandboxed-tool-dispatch.ts` | Returns failed tool result telling model to use KB or MCP. |

- **Cloud resource naming & reclaim:**
  - `allocateExecutionEnvironmentInstance` calls `persistDerivedProviderInstanceRef` **before** `provisionProviderInstance` using `resolveGcloudVmTarget`/`resolveGcloudFunctionTarget` — **only** when the name is unique `buildGcloudInstanceName(instance.id)` (pinned template `instanceName`/`jobName` stays post-provision so one row cannot terminate another's VM).
  - `provisionDocker` only adopts an existing container if its `nessie.instance-id` label matches **this** instance (system labels stamped after template labels); otherwise fails `DOCKER_CONTAINER_NAME_IN_USE`.
  - Both `expireExecutionLeases` (`...:lease-expired:`) and `markProvisionFailure` (`...:provision-failed:`) call `enqueueAbandonedMachineTermination` **only** when their own `updateMany` transitioned `pending`/`provisioning` (`count === 1`) AND the provider ref is host-independent (`gcloud`, never `docker` — docker keeps `EXECUTION_LEASE_EXPIRED` for manual host cleanup). `persistTermination` preserves `failed` `error_message` (moving prior error to `errorBeforeTermination` on unverified terminate).
  - Conditional write returning 0 rows inside Prisma tx MUST throw a private rollback sentinel (e.g. `ProvisionPersistConflict`, caught at tx boundary to return `false`) so partial writes never commit.
  - `expireExecutionLeases` processes <=50 oldest expired leases per pass with per-row `try`/`catch` so one poisoned row cannot starve the fleet.
- **Large downloads (`storage.signedDownloadMinBytes`, default 8 MiB):** After authorizing the caller, `fileService.openDownload` answers `302` (`private, no-store`, `no-referrer`) to a 60s single-GET signed URL when `storage.publicEndpoint` is configured (falls back to proxying on absence/error). Both proxied and signed downloads use `fileContentDisposition` (ASCII + UTF-8 filename*).

## 9. Realtime ordering, replay & blue-green compatibility

- **Commit order = ID order (`packages/runtime/src/realtime-publish.ts`):** Every durable publish runs in one tx on one pooled client: `BEGIN` → `pg_advisory_xact_lock(hashtextextended(<scope>, 0))` → `INSERT` → `pg_notify` with returned ID → `COMMIT`.
  - Lock scopes match connection watermarks: `realtime:thread:<threadId>` (SSE `lastSequence`) and `realtime:org:<organizationId>` (WS/user SSE `lastEventId`). Transport is the sole writer (`api/src/services/realtime-events.ts` is read-only replay). Ephemeral `publishSseEphemeral` writes no row and takes no lock.
  - Listeners skip IDs <= watermark without advancing watermark and log a warn (`api/src/realtime/hub.ts`).
- **LISTEN reconnect & gap detection (`api/src/realtime/connection-hydration.ts`):**
  - On LISTEN reconnect, re-hydrate every registered connection from its watermark (30s self-probe detects dead sockets).
  - Replay queries `MAX_REPLAY_EVENTS + 1`; overflow emits id-less `realtime.gap` triggering REST bootstrap (`admin/src/facades/realtime/realtime-gap.ts`).
  - Hub enforces live selected-team/approver checks before WS/SSE/replay; login revocation closes all active sockets/streams and is rechecked per delivery.
- **Live-only stream exclusions:** `Last-Event-ID` replay skips 5 preview types (`stream.start`, `stream.reasoning`, `stream.thinking.tool`, `stream.delta`, `stream.document.delta`) while advancing watermark; durable state comes from REST (`/runs/:runId/thinking`, `/document-streams/:sessionId`, and `stream.done`'s `messageId`). Any new non-REST-recoverable event type MUST be replayable.
- **Blue-green safety:**
  - Older replicas dereference `kind`, `eventId` → `message`, and `scopes.filter` unchecked; new shapes (like `sse-ref`/`ws-ref`) keep data under `ref` with empty `scopes: []` until no older replica exists.
  - **Expand-before-write:** Ship new enum values / `thread_stream_events` kinds / `RunThinkingEntrySchema` readers one release before any writer emits them.
  - **`pg_notify` payload cap:** Oversized durable payloads fall back to `*-ref` (re-read serially on transport to preserve watermark order); oversized rowless notifications drop and log.

## Replica-local inference sockets

- Per-replica host socket registry is constructed in `api/src/index.ts` (passed via `RouteDeps`, never module state); Postgres holds authoritative attempts, fences, and sealed receipts. All replicas `LISTEN nessie_local_inference`; only the replica holding the host's socket pushes `attempt_available`.
- Live token frames bypass Postgres: standalone workers open internal WS (`worker/src/local-inference-channel-client.ts`, `NESSIE_API_INTERNAL_ORIGINS` + `NESSIE_INTERNAL_SERVICE_SECRET`) to every resolved replica IP and send `watch { attemptId, dispatchFence }` (backoff 1s→30s on drop; embedded local worker uses in-process relay). Dropped frames stop streaming and complete from the durable receipt.
- `onReconnect` triggers immediate claim/read; `PgQueueProvider.reconcile()` sweeps every 60s as backstop.
