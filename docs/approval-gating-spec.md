# Approval Gating Spec

> Status: target-state design for Phase 2.

## 1) Objective

Provide a lightweight, auditable approval workflow that gates sensitive agent actions before they execute. In Phase 2, approval gating is v1: simple request/resolve with expiry, not a full multi-step workflow engine.

The system must:

- pause agent execution when a gated action is requested,
- notify eligible approvers in real time,
- resume or abort execution based on approval/rejection,
- record the full decision trail for audit,
- integrate with the existing task/run state machine without introducing a parallel workflow model.

Cross-links:

- [organization-governance-spec.md](./organization-governance-spec.md) section 4.5
- [shared-type-contracts-spec.md](./shared-type-contracts-spec.md) section 4 (`approval.needed` event, `AuthorizedActionContext.approval`)
- [hosted-app-architecture.md](./hosted-app-architecture.md) section 5 (control-plane invariants)

## 2) Core rules

- **an approval is answered on a card in a conversation, and there is no list of
  them.** `GET /api/approvals` still exists for agents and scripts; no screen
  reads it. Every creator writes an `approvalGate` message
  (`ApprovalGateMetadataSchema`), placed by
  `packages/team-admin/src/approval-card.ts`: the originating thread, plus the
  Personal Assistant conversation of any required approver who cannot see it.
  That copy goes only to an approver who is a member of the approval's team, in
  their assistant conversation in that team — opened for them if they never
  have — and to nobody outside the team; the originating room still holds the
  card (docs/standards/team-model.md → "The team is the data boundary").
  Resolution stamps every copy, because the same approval can be waiting in a
  room and in two owners' assistant conversations at once.
  A durable specialist or temporary assignment has an isolated execution
  thread. Its card uses that thread and the same Personal Assistant routing;
  delegation never lends the coordinator's approval proof to a child.
  The card is the question, answered once on it (`ApprovalGate`): one primary
  button named for the action — **Send** for an email, **Approve** otherwise
  — and one secondary **Cancel**, which rejects. There is no Approve | Reject
  choice and no second confirmation dialog. An answered card stays in the
  conversation as the record. An email's form closes and the ordinary card says
  whether it was approved or rejected, by whom and when
  (`ApprovalDecisionLine`), and never repeats the draft.

- every approval request is scoped to one task or run,
- approval requests carry the action description, requesting agent, and reason,
- approvers are resolved from the policy chain (org owner, project admin, channel admin, or explicit approver role),
- approvals have a configurable TTL (default: 1 hour),
- expired approvals auto-reject with reason `APPROVAL_EXPIRED`,
- one approval request may be resolved exactly once (approve or reject),
- resolution stores the resolver's server-captured actor context and effect intent in the same conditional write; inline effect delivery keeps normal response behavior, and the maintenance sweep retries unfinished delivery after failure or an expired lease,
- tool continuation consumes its durable checkpoint once; DeepCRM keeps the actual presser's UOA identity reference, never the run starter's or a maintenance service's identity,
- document publication binds the version ID, page revision, draft revision and
  space under the same page row lock used by draft writers. A repeat request
  for that revision reuses its pending approval. A draft edit expires that
  approval in its originating conversations. Only a fresh request can present
  the updated draft for approval,
- graceful API shutdown stops maintenance timers and awaits their active bodies before closing the database pool,
- resumption after approval must not duplicate side effects (idempotency via continuation token),
- inline workers dispatch the arguments and receipts returned by the authorizer. They cannot spend the parent run's approval. Delegated MCP and executor actions use the same automated reviewer as the parent, and inline workers stop if a person must decide,
- direct Microsoft 365 sends bind the selected mailbox, recipients, content, format, reply metadata and attachments to the approval. The worker checks the exact payload on resume and again before sending. Older direct approvals without a pinned mailbox require fresh approval,
- a resumed call carrying a verified approval for its exact tool and arguments is not sent to automated review again, whatever the agent's `reviewMode`: the person's answer is the decision (`worker/src/run/execute/tool-authorization.ts`); a proof for other arguments verifies nothing and leaves the call to its ordinary gates,
- rejection terminates the gated action and transitions the task/run to failed with reason,
- the `waiting_approval` agent status from Phase 1 is now wired to real approval requests.

## 3) Data model

### Prisma schema additions

```prisma
model ApprovalRequest {
  id              String   @id @default(uuid()) @db.Uuid
  organizationId  String   @db.Uuid
  projectId       String?  @db.Uuid
  teamId          String?  @db.Uuid
  channelId       String?  @db.Uuid
  taskId          String?  @db.Uuid
  runId           String?  @db.Uuid
  agentId         String   @db.Uuid
  requesterId     String   @db.Uuid  // the actor (user or agent) who triggered the gated action
  action          String              // machine-readable action name (e.g. "tool.execute.ssh", "file.write.outside_root")
  reason          String              // human-readable description of why approval is needed
  context         Json     @default("{}") // arbitrary context for the approver (tool args, file path, etc.)
  status          ApprovalStatus @default(pending)
  resolverId      String?  @db.Uuid  // the user who approved or rejected
  resolvedAt      DateTime?
  resolution      String?             // "approved" or "rejected"
  resolutionNote  String?             // approver's optional note
  continuationToken String? @unique   // idempotency key for resuming the gated action
  expiresAt       DateTime
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt

  organization    Organization @relation(fields: [organizationId], references: [id])
  agent           Agent        @relation(fields: [agentId], references: [id])

  @@index([organizationId, status])
  @@index([agentId, status])
  @@index([taskId])
  @@index([runId])
  @@index([status, expiresAt])
}

enum ApprovalStatus {
  pending
  approved
  rejected
  expired
}
```

### `packages/schemas` additions

```ts
type ApprovalRequestRecord = {
  id: string;
  organizationId: OrganizationId;
  projectId?: ProjectId;
  teamId?: TeamId;
  channelId?: ChannelId;
  taskId?: string;
  runId?: string;
  agentId: AgentId;
  requesterId: string;
  action: string;
  reason: string;
  context: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  resolverId?: string;
  resolvedAt?: string;
  resolution?: 'approved' | 'rejected';
  resolutionNote?: string;
  expiresAt: string;
  createdAt: string;
};
```

## 4) State machine

```
pending --> approved   (explicit approve by authorized user)
pending --> rejected   (explicit reject by authorized user)
pending --> expired    (TTL reached, background sweep or lazy check)
```

Once resolved (approved/rejected/expired), an approval request is immutable.

## 5) Gated action categories (Phase 2 v1)

Phase 2 gates these action categories:

- `tool.execute.privileged` -- any tool not in the safe-tools list
- `agent.spawn.elevated` -- spawning sub-agents with elevated tool grants
- `data.export` -- exporting data outside the organization boundary
- `admin.member.remove` -- removing users from the organization
- `admin.channel.delete` -- deleting a channel

The gate is determined by checking the action against the policy chain. If any policy layer requires approval for the action, a request is created.

Additional gated categories will be added in Phase 3+ as the tool and policy systems expand.

## 6) API endpoints

All endpoints require authentication. All paths are under `/api/`.

### `POST /api/approvals`

Create an approval request. Called internally by the worker when a gated action is detected.

```ts
// Request
{
  taskId?: string;
  runId?: string;
  agentId: string;
  action: string;
  reason: string;
  context?: Record<string, unknown>;
  ttlSeconds?: number; // default 3600
}

// Response -- ApiResponse<ApprovalRequestRecord>
```

### `GET /api/approvals`

List approval requests. Filtered by scope from actor context.

```ts
// Query params
{
  status?: 'pending' | 'approved' | 'rejected' | 'expired';
  agentId?: string;
  channelId?: string;
  limit?: number;  // default 50
  cursor?: string;
}

// Response -- ApiResponse<ApprovalRequestRecord[]> with PaginationMeta
```

### `GET /api/approvals/:approvalId`

Get a single approval request.

```ts
// Response -- ApiResponse<ApprovalRequestRecord>
```

### `POST /api/approvals/:approvalId/resolve`

Approve or reject a pending request. Only authorized approvers may call this.

```ts
// Request
{
  resolution: 'approved' | 'rejected';
  note?: string;
}

// Response -- ApiResponse<ApprovalRequestRecord>
```

Error cases:

- `APPROVAL_NOT_FOUND` (404) -- approval does not exist
- `APPROVAL_ALREADY_RESOLVED` (409) -- already approved/rejected/expired
- `APPROVAL_EXPIRED` (410) -- TTL reached
- `NOT_AUTHORIZED_APPROVER` (403) -- caller does not have approval rights
- `DEEPCRM_SIGN_IN_REQUIRED` (403), `DEEPCRM_APPROVER_MUST_DIFFER` (403),
  `DEEPCRM_APPROVER_ROLE_REQUIRED` (403) -- a `deepcrm.tool.continue` request
  the caller may not answer (section 9)

### `GET /api/approvals/pending/count`

Return count of pending approvals for the current user's scope. Used by the admin UI for badge counts.

```ts
// Response -- ApiResponse<{ count: number }>
```

## 7) Worker integration

### Pause flow

1. Worker detects a gated action (tool execution, spawn, etc.).
2. Worker transitions the run to `waiting_approval` status.
3. Worker transitions the agent to `waiting_approval` status.
4. Worker calls `POST /api/approvals` internally (or directly inserts via shared service).
5. Worker generates a `continuationToken` and stores it on the approval request.
6. Worker emits `approval.needed` WebSocket event.
7. Worker returns from the current job handler -- the job is considered complete (not failed).

### Resume flow

1. User resolves the approval via `POST /api/approvals/:id/resolve`.
2. API updates the approval record.
3. If approved:
   a. API enqueues a `run.resume` job with the `continuationToken`.
   b. Worker picks up the job, verifies the continuation token, and resumes execution.
   c. Worker transitions agent back to `executing`.
4. If rejected:
   a. API transitions the run to `failed` with reason `APPROVAL_REJECTED`.
   b. API transitions the agent to `idle`.
   c. API emits `run.updated` and `agent.status` WebSocket events.

### Expiry sweep

A periodic check (every 60 seconds, via pgqueue or cron job) transitions `pending` approvals past their `expiresAt` to `expired` and fails associated runs.

## 8) WebSocket events

Uses the existing `approval.needed` event from `WsEventMap`:

```ts
'approval.needed': {
  taskId: string;
  approvalId: string;
  agentId: string;
  action: string;
  reason: string;
};
```

New Phase 2 event:

```ts
'approval.resolved': {
  approvalId: string;
  taskId: string;
  agentId: string;
  outcome: 'approved' | 'rejected' | 'expired';
  resolverId?: string;
  resolvedAt: string;
};
```

## 9) Approver resolution

Phase 2 v1 uses simple role-based approver resolution:

1. Organization owners can approve any request in their org.
2. Users with the `admin` role on the project/team can approve requests in their scope.
3. The requesting user/agent cannot approve their own request.

Phase 3+ will add explicit approver assignment, delegation, and escalation.

### DeepCRM continuations (`deepcrm.tool.continue`)

A DeepCRM tool that answers `input_required` parks its run on an
`ApprovalRequest` with action `deepcrm.tool.continue` (the rule in full:
[`docs/standards/deepcrm.md`](standards/deepcrm.md)). DeepCRM, not Nessie,
decides who may answer, and the continuation is sent to DeepCRM signed as
whoever pressed, so this kind has its own approver predicate, checked at
resolve from the presser's live standing (`deepCrmApproverRefusal`):

| Kind | May press | Refusal |
|---|---|---|
| both | a caller whose session carries a UOA sign-in (with a token version) for the request's UOA organisation | 403 `DEEPCRM_SIGN_IN_REQUIRED` (never 401, which the admin's client reads as an expired session) |
| `confirm` | only the person the run acted for (`requiredApproverUserId`) | 403 `APPROVER_REQUIRED` |
| `approval` | anyone but the person who asked | 403 `DEEPCRM_APPROVER_MUST_DIFFER` |
| `approval` | a live UOA team role (or organisation ownership) satisfying the required one: an owner satisfies `admin`, an admin never `owner` | 403 `DEEPCRM_APPROVER_ROLE_REQUIRED` |

The required role is DeepCRM's own, from the elicitation's
`params._meta["live.deepcrm/required_role"]` (`owner` for erasure and
suppression removal, else `admin`; `admin` when absent, `owner` when unknown),
stored as `context.deepCrm.requiredRole`. The run's card and its
`approval.needed` carry the row's own action, `deepcrm.tool.continue`.

The generic `SELF_APPROVAL` check compares the requesting agent with the
actor and never blocks a person; the table above is the check that does.

Approved **or** rejected, the effect resumes the parked run
(`resumeDeepCrmRunFromApproval`): the continuation run's actor context carries
`approval.approverIdentity` — the presser's UOA identity, captured at resolve
— beside the one-shot `approvalProof`, and its job payload carries one
`preparedToolCalls` entry (`approval:<approvalId>`, the frozen arguments) and
`deepCrmContinuation { approvalId, decision, note }`. The worker runs that call
before any model turn, consumes the proof once, and re-issues DeepCRM's call
signed as the presser. A confirmation expires after 14 minutes and an approval
after 23 hours (inside DeepCRM's own windows); an expired request closes the
parked run with a line saying nobody decided. Turning DeepCRM off for the team
expires every pending request with note `team_off`.

## 10) Frontend integration

### Admin UI additions

- **Approval inbox** in the settings/admin area showing pending approvals
- **Approval badge count** on the navigation showing pending count
- **Approval detail** with action description, context, approve/reject buttons, and optional note
- **Agent detail drawer** enhancement: show pending approval when agent is in `waiting_approval` state with approve/reject inline

### Domain facade

Add `approvals` facade following the standard pattern:

- `approvals/hooks.ts` with `useApprovals()`, `usePendingApprovalCount()`, `useResolveApproval()`
- Cache invalidation on `approval.needed` and `approval.resolved` WebSocket events

## 11) Audit integration

Every approval creation and resolution emits an audit log entry (see [audit-trail-spec.md](./audit-trail-spec.md)):

- `approval.created` -- with requester, action, reason
- `approval.approved` -- with approver, note
- `approval.rejected` -- with approver, note, reason
- `approval.expired` -- with original requester, action

## 12) Cross-links

- [organization-governance-spec.md](./organization-governance-spec.md)
- [shared-type-contracts-spec.md](./shared-type-contracts-spec.md)
- [hosted-app-architecture.md](./hosted-app-architecture.md)
- [audit-trail-spec.md](./audit-trail-spec.md)
- [implementation-phases.md](./implementation-phases.md)
