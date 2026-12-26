# Audit Trail Spec

> Status: target-state design for Phase 2.

## 1) Objective

Provide an immutable, queryable audit log of all control-plane actions across the organization. The audit trail is a governance and compliance feature, not a debugging tool.

The system must:

- record every control-plane mutation with actor, resource, action, and outcome,
- scope audit entries to the organization hierarchy (org/project/team/channel),
- provide filtered query access to authorized users,
- preserve entries immutably (no update, no delete except by retention policy),
- emit audit entries synchronously with the action (not as a background afterthought).

Cross-links:

- [organization-governance-spec.md](./organization-governance-spec.md) section 5.3
- [hosted-app-architecture.md](./hosted-app-architecture.md) section 8 (Postgres for audit)
- [shared-type-contracts-spec.md](./shared-type-contracts-spec.md) section 9 (actor context)

## 2) Core rules

- every control-plane mutation emits exactly one audit entry,
- audit entries are append-only -- no updates, no soft deletes,
- audit entries carry the full `AuthorizedActionContext` snapshot at time of action,
- audit entries are organization-scoped and respect project/team/channel hierarchy,
- read access to audit logs requires `admin` or `owner` role at the appropriate scope level,
- audit entries must not contain secrets, credentials, or full request/response bodies,
- sensitive fields in action context must be redacted before persistence (e.g. password fields replaced with `[REDACTED]`),
- audit entries must include a `requestId` for correlation with other system events.

## 2a) Tamper-evidence — per-organization SHA-256 hash chain

Append-only is a policy; the hash chain makes it *verifiable*. Every new
`AuditLog` row is linked into a per-organization SHA-256 hash chain, ported from
block/buzz's `buzz-audit` crate (per-entry hash over canonical JSON + previous
hash, single-writer serialization, verify operation). Implemented once in
`@nessie/db` (`packages/db/src/audit-chain.ts`) and shared by the API and worker
audit writers.

- **Columns.** `AuditLog` gains two nullable strings: `prevHash` (`prev_hash`)
  and `entryHash` (`entry_hash`). `entryHash = sha256(canonicalJson(fields,
  prevHash))`; `prevHash` is the previous chained entry's `entryHash` for the
  same organization, `null` for the genesis (first) entry.
- **Pre-chain epoch, no backfill.** Both columns are nullable because rows
  written before this feature existed have `entryHash = null`. Those rows form a
  pre-chain epoch: the tip lookup and the verify walk ignore them, so the chain
  simply starts at the first new row per organization (genesis, `prevHash =
  null`). Nothing is backfilled.
- **Canonical field contract (frozen).** The digest is taken over a
  deterministic JSON serialization (object keys sorted recursively; `undefined`
  normalized to `null`) of exactly these fields: `action`, `actorId`,
  `actorType`, `channelId`, `createdAt` (ISO 8601), `ipAddress`, `metadata`,
  `organizationId`, `outcome`, `prevHash`, `projectId`, `reason`, `requestId`,
  `resourceId`, `resourceType`, `teamId`, `userAgent`. The row `id` (a random
  UUID) is intentionally excluded; `entryHash` is the output, not an input.
  Changing this serialization requires a chain-version bump.
- **Single-writer serialization.** `writeAuditEntry(prisma, input)` runs in one
  interactive transaction: take a transaction-scoped PostgreSQL advisory lock
  keyed on the organization id (`pg_advisory_xact_lock(hashtextextended(
  'audit_chain:' || orgId, 0))`, the established pattern), read the current
  chain tip's `entryHash`, compute this entry's `entryHash`, then insert. The
  lock serializes concurrent writers for one organization so the chain cannot
  fork. To keep `[createdAt asc]` a total per-org order consistent with
  insertion — Postgres `timestamp(3)` is millisecond precision, so two
  lock-serialized writes can share a millisecond — the write stamps
  `createdAt = max(now, tip.createdAt + 1ms)`, making it strictly monotonic per
  organization so neither the tip read nor the verify walk can disagree with the
  chain-link order. Per-org chains keep tenants isolated and avoid a global write
  bottleneck. All three audit-write sites (`api` `emitAuditEvent`, worker
  `emitWorkerAuditEvent`, and the comms OAuth-callback write) route through this
  one function.
- **Verification.** `verifyAuditChain(prisma, organizationId)` walks the chain
  in insertion order, streaming in keyset-cursor pages (default 500 rows) so an
  arbitrarily long chain never loads fully into memory. For each entry it checks
  `prevHash` links to its predecessor's `entryHash` and that a fresh
  recomputation matches the stored `entryHash`. It returns
  `{ valid, checkedCount, firstBreak?: { id, reason } }`, where `reason` is
  `entry_hash_mismatch` (content mutated), `broken_link` (an entry was
  deleted/inserted/reordered), or `unexpected_prev_hash` (a non-null `prevHash`
  on what should be genesis).
- **What the route answers.** `GET /api/v1/workflows/audit-log/verify` walks the
  organisation's chain, because its links cross teams, but names and counts only
  what the selected team's log holds: `checkedCount` and `unchainedCount` are
  that team's entries, and `firstBreak.id` is left out when the broken entry is
  not one the team can open
  ([audit-verification.ts](../api/src/services/audit-verification.ts)).

## 3) Data model

### Prisma schema additions

```prisma
model AuditLog {
  id              String   @id @default(uuid()) @db.Uuid
  organizationId  String   @db.Uuid
  projectId       String?  @db.Uuid
  teamId          String?  @db.Uuid
  channelId       String?  @db.Uuid
  actorType       String              // "user" | "agent" | "service" | "system"
  actorId         String              // userId, agentId, or service identifier
  action          String              // machine-readable action (e.g. "user.created", "channel.deleted")
  resourceType    String              // "user" | "channel" | "agent" | "approval" | "tool" | "project" | "team" | "organization"
  resourceId      String?             // ID of the affected resource
  outcome         String              // "success" | "denied" | "error"
  reason          String?             // denial reason code or error message
  metadata        Json     @default("{}") // action-specific context (non-sensitive)
  requestId       String              // correlation with request lifecycle
  ipAddress       String?             // client IP when available
  userAgent       String?             // client user-agent when available
  createdAt       DateTime @default(now())

  organization    Organization @relation(fields: [organizationId], references: [id])

  @@index([organizationId, createdAt])
  @@index([organizationId, action])
  @@index([organizationId, actorId])
  @@index([organizationId, resourceType, resourceId])
  @@index([requestId])
}
```

### `packages/schemas` additions

```ts
type AuditLogRecord = {
  id: AuditLogId;
  organizationId: OrganizationId;
  projectId?: ProjectId;
  teamId?: TeamId;
  channelId?: ChannelId;
  actorType: 'user' | 'agent' | 'service' | 'system';
  actorId: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  outcome: 'success' | 'denied' | 'error';
  reason?: string;
  metadata: Record<string, unknown>;
  requestId: string;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
};

type AuditAction =
  // Auth
  | 'auth.bootstrap'
  | 'auth.login'
  | 'auth.logout'
  | 'auth.login_failed'
  // Users
  | 'user.created'
  | 'user.updated'
  | 'user.deleted'
  | 'user.role_changed'
  // Organizations
  | 'organization.updated'
  // Projects
  | 'project.created'
  | 'project.updated'
  | 'project.deleted'
  | 'project.member_added'
  | 'project.member_removed'
  // Teams
  | 'team.created'
  | 'team.updated'
  | 'team.deleted'
  | 'team.member_added'
  | 'team.member_removed'
  // Channels
  | 'channel.created'
  | 'channel.updated'
  | 'channel.deleted'
  | 'channel.member_added'
  | 'channel.member_removed'
  | 'channel.visibility_changed'
  // Agents
  | 'agent.created'
  | 'agent.updated'
  | 'agent.retired'
  | 'agent.restored'
  | 'agent.deleted'
  | 'agent.bound'
  | 'agent.unbound'
  // Tools (Phase 2 — superseded by Phase 3 tool.grant.updated)
  | 'tool.granted'
  | 'tool.revoked'
  // Approvals
  | 'approval.created'
  | 'approval.approved'
  | 'approval.rejected'
  | 'approval.expired'
  // Token ledger
  | 'pricing.created'
  | 'pricing.updated'
  | 'pricing.deleted'
  // Policy
  | 'policy.updated'
  | 'policy.evaluated'
  // Phase 3 — Tool registry
  | 'tool.created'
  | 'tool.updated'
  | 'tool.deleted'
  | 'tool.grant.updated'
  | 'tool.bundle.imported'
  | 'tool.bundle.approved'
  | 'tool.bundle.rejected'
  | 'tool.execution.denied'
  // Phase 3 — Prompt layers
  | 'prompt.created'
  | 'prompt.updated'
  | 'prompt.deleted'
  // Phase 3 — Secrets
  | 'secret.created'
  | 'secret.updated'
  | 'secret.rotated'
  | 'secret.revoked'
  | 'secret.deleted'
  | 'secret.resolved'
  | 'secret.access_check'
  | 'secret.access_denied'
  | 'secret.grant.created'
  | 'secret.grant.deleted'
  // Phase 3 — Verification
  | 'verification.challenge.started'
  | 'verification.challenge.verified'
  | 'verification.challenge.failed'
  | 'verification.challenge.expired'
  | 'verification.challenge.cancelled'
  | 'verification.factor.enrolled'
  | 'verification.factor.revoked'
  | 'verification.policy.created'
  | 'verification.policy.updated'
  | 'verification.policy.deleted'
  // Phase 3 — Knowledge base: first-party envelope
  | 'kb.space.created'
  | 'kb.space.updated'
  | 'kb.space.archived'
  | 'kb.page.created'
  | 'kb.page.updated'
  | 'kb.page.published'
  | 'kb.page.moved'
  | 'kb.page.restored'
  | 'kb.page.archived'
  // Phase 3 — Knowledge base: external facade
  | 'kb.source.linked'
  | 'kb.source.reindexed'
  | 'kb.source.removed'
  | 'kb.document.read'
  | 'kb.search.executed'
  | 'kb.search.summary'
  | 'kb.share.granted'
  | 'kb.share.revoked'
  // Phase 3 — Translation
  | 'translation.org_language.changed'
  | 'translation.user_language.changed'
  | 'translation.thread_language.changed'
  | 'translation.session_language.changed'
  | 'translation.executed';              // runtime: message translated (captures provider, model, source/target language, truncation)
```

## 4) Audit emitter

### Service-layer integration

Create a shared audit emitter that all API services call after mutations:

```ts
interface AuditEmitter {
  emit(entry: {
    actorContext: AuthorizedActionContext;
    action: AuditAction;
    resourceType: string;
    resourceId?: string;
    outcome: 'success' | 'denied' | 'error';
    reason?: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
    userAgent?: string;
  }): Promise<void>;
}
```

Rules:

- the emitter extracts `organizationId`, `projectId`, `teamId`, `channelId` from `actorContext.tenant`,
- the emitter extracts `actorType`, `actorId` from `actorContext.actor`,
- the emitter extracts `requestId` from `actorContext.actionContext`,
- the emitter writes directly to Postgres in the same transaction when possible, or immediately after the mutation,
- the emitter must never throw in a way that rolls back the primary mutation -- audit write failures should be logged as errors but not block the user action,
- the emitter redacts known sensitive field names from metadata (`password`, `secret`, `token`, `apiKey`, `credential`).

### Fastify hook integration

A Fastify `onResponse` hook can capture `ipAddress` and `userAgent` for all requests. The audit emitter receives these from the request context.

## 5) API endpoints

All endpoints require authentication with `admin` or `owner` role.

### `GET /api/audit-log`

Query audit entries for the caller's organization.

```ts
// Query params
{
  action?: string;           // filter by action type
  actorId?: string;          // filter by actor
  resourceType?: string;     // filter by resource type
  resourceId?: string;       // filter by specific resource
  projectId?: string;        // narrow to project
  teamId?: string;           // narrow to team
  channelId?: string;        // narrow to channel
  outcome?: 'success' | 'denied' | 'error';
  from?: string;             // ISO timestamp lower bound
  to?: string;               // ISO timestamp upper bound
  limit?: number;            // default 50, max 200
  cursor?: string;           // opaque cursor
}

// Response -- ApiResponse<AuditLogRecord[]> with PaginationMeta
```

### `GET /api/audit-log/:entryId`

Get a single audit entry.

```ts
// Response -- ApiResponse<AuditLogRecord>
```

### `GET /api/audit-log/verify`

Owner-only. Walk the caller's organization audit hash chain (see section 2a) and
report whether it is intact. The counts and the broken entry's id cover only what
the selected team's log holds.

```ts
// Response -- ApiResponse<{
//   valid: boolean;
//   checkedCount: number;               // this team's chained entries verified
//   firstBreak?: { id?: string; reason: string }; // no id: the team cannot open that entry
//   unchainedCount: number;             // this team's pre-chain entries, which carry no hash
// }>
```

`unchainedCount` exists so an answer is never a claim about entries nobody
checked: the admin says "All 12,431 entries verified, none altered" of the
chained entries and names the older ones separately.

### `GET /api/audit-log/export`

Owner-only. Every entry the list's filters match (the same query parameters
as `GET /api/audit-log`, minus `cursor`, `direction` and `limit`), for the
caller's organisation, as CSV: newest first, streamed in keyset pages of 500
over `(createdAt, id)`, one header row, the entry's own fields and exact ids
(no resolved names). A cell beginning with `=`, `+`, `-`, `@`, a tab or a
carriage return is written with a leading apostrophe so a spreadsheet opens it
as text. The list, the entry and the export build their `where` and their
record through one function each (`buildAuditLogWhere`, `toAuditLogRecord` in
`api/src/services/audit.ts`), so a filter cannot mean one thing on screen and
another in the file. Taking an export is itself recorded, as `audit.exported`
with the filters it was taken with.

### `GET /api/audit-log/summary`

Aggregate summary for dashboard use.

```ts
// Query params
{
  from?: string;
  to?: string;
  groupBy: 'action' | 'actorId' | 'resourceType' | 'outcome';
}

// Response -- ApiResponse<Array<{ key: string; count: number }>>
```

## 6) Phase 2 audited actions

Every control-plane mutation in Phase 2 must emit an audit entry. The complete list:

| Service | Action | Resource Type |
|---------|--------|---------------|
| Auth | `auth.bootstrap` | user |
| Auth | `auth.login` | user |
| Auth | `auth.logout` | user |
| Auth | `auth.login_failed` | user |
| Users | `user.created` | user |
| Channels | `channel.created` | channel |
| Channels | `channel.member_added` | channel |
| Agents | `agent.created` | agent |
| Agents | `agent.retired` | agent |
| Agents | `agent.restored` | agent |
| Agents | `agent.deleted` | agent |
| Agents | `agent.bound` | agent |
| Approvals | `approval.created` | approval |
| Approvals | `approval.approved` | approval |
| Approvals | `approval.rejected` | approval |
| Approvals | `approval.expired` | approval |
| Pricing | `pricing.created` | pricing |
| Pricing | `pricing.updated` | pricing |
| Pricing | `pricing.deleted` | pricing |

Phase 3+ will add: project/team CRUD, tool grants, policy changes, secret access, and member role changes.

## 7) Retention

Phase 2 retention rules:

- audit entries are retained indefinitely by default,
- no automatic purge or archive in Phase 2,
- Phase 5 will add configurable retention policies with export-before-delete support.

## 8) Frontend integration

### Admin UI — Admin › Security › Audit log (built)

The trail is the owner's tab of `/admin/security` (`AuditLogPage`); the page
itself also serves organisation administrators the programs signed in as
people.

- **Rows** read as words: the action through `audit-words.ts` in the admin's
  vocabulary ("Team member added"; a knowledge page is a document, an executor
  a computer), its outcome as Succeeded, Refused or Failed, who did it, what
  it touched, and when. Each row opens the entry.
- **The actor is a name, not an id.** `actorType` + `actorId` are resolved to
  a display name by `admin/src/components/shared/ActorName.tsx`, shared with
  the approvals surface; the kind word is always printed beside it and the
  exact `actorId` stays on the row's `title`. An actor no directory can name (a
  deleted agent, a named system component) keeps its id rather than rendering
  blank.
- **Filters are the API's own, in the address:** Who (`?actor=`, the actors
  the trail holds, most active first), What (`?action=`, the actions it
  holds), the outcome strip (`?outcome=`), From and To (`?from=` / `?to=`, a
  day each, sent as the first and last instant of that day where the reader
  is), and one Where choice (`?team=` or `?project=`). Who and What offer what
  is there because the list filters by exact value. A filter change drops the
  list's page; leaving the tab drops the filters.
- **An entry** is its own screen, `/admin/security/audit/:entryId` (depth 2,
  parent Security): what happened in words, its details, the exact record
  (action code, ids, request, address, client), and doorways to the same
  actor's entries and every entry of the same action.
- **Export** downloads what the filters match (`GET /api/audit-log/export`).
- **Verify integrity** runs the chain walk on request and answers in a
  sentence: "All 12,431 entries verified, none altered", the entries older
  than the chain counted separately, or the kind of break and how many
  entries before it are intact, with a link to the entry it stopped at when
  the team can open it.
- **On a phone** Export and Verify integrity are their icons (`compact` on the
  `single` layout), each still named for a screen reader and in its tooltip,
  so the header keeps "Organisation" and "Security" whole beside them.

### Domain facade

`admin/src/facades/audit/hooks.ts`: `useAuditLog` (the paged list, cursor in
the address), `useAuditEntry`, `useAuditSummary` (the actions and actors the
filters offer), `useAuditVerification` (run on request) and
`downloadAuditExport`; its key family is `facades/audit/keys.ts`.

## 9) Security

- audit log read access requires `admin` or `owner` role,
- audit log has no write API (entries are created internally only),
- `POST /api/audit-log` does not exist -- this is deliberate,
- metadata must never contain secrets, passwords, tokens, or API keys,
- IP addresses are stored for forensic purposes and are subject to privacy/retention policy in Phase 5.

## 10) Cross-links

- [organization-governance-spec.md](./organization-governance-spec.md)
- [shared-type-contracts-spec.md](./shared-type-contracts-spec.md)
- [hosted-app-architecture.md](./hosted-app-architecture.md)
- [approval-gating-spec.md](./approval-gating-spec.md)
- [implementation-phases.md](./implementation-phases.md)
