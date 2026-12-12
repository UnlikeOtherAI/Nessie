# Approvals — DeepCRM's `input_required` as a Nessie approval card

Requirement 4's second half. Decision D7 of the [overview](overview.md). The
rule this chapter keeps is the approval-gating standard's: *an approval is
answered in the conversation it came from, and there is no list of them*.

## What DeepCRM sends

Two elicitations, both `resultType: "input_required"` with a single
`inputRequests` key and an opaque `requestState` (mcp-surface §0.4, DeepCRM
`api/src/mcp/tools/approval.ts` and `schema.ts`):

| Key | Raised by | Who may answer, per DeepCRM | Schema | TTL |
|---|---|---|---|---|
| `confirm` | `crm_object_type_archive`, `crm_attribute_archive`, `crm_relation_type_archive` when values would be hidden and no approval is needed | the **same** human (`payload.uoaUserId === ctx.onBehalfOf.uoaUserId`), same app | `{ confirmed: boolean }` | 900 s |
| `approval` | the 17 `withApproval` tools when the person's policy says deny-with-approval (`APPROVAL_REQUIRED`) | a **different** human whose role satisfies `required_role` — `owner` for `crm_record_erase`, `crm_suppression_remove` and the webhook tools, `admin` otherwise ([deepcrm-changes.md](deepcrm-changes.md) makes an owner satisfy `admin`) | `{ approved: boolean, note?: string }` | 24 h |

The continuation is the same `tools/call` with `inputResponses` and the echoed
`requestState` as params-level siblings of `arguments`; DeepCRM executes from
its stored argument snapshot and consumes the approval row once, in the
mutation's transaction.

## Nessie's shape: one action, two answerers

Two facts of today's machinery decide the design (both verified in code):
`ApprovalRequest.action` is a closed vocabulary (`APPROVAL_ACTIONS`,
`runApprovalEffect` throws on anything else — the 08-24 plan's
`deepcrm:<tool>` would have failed `ApprovalActionSchema`), and a granted
approval today re-runs the gated call **as the requester** — the approver
reaches the resumed run only as `resumedByUserId`, their UOA identity dropped.
DeepCRM needs the continuation signed as the person who decided, so the
approval effect gains that identity and the worker signs the continuation
with it.

New action: `deepcrm.tool.continue` in `packages/schemas/src/approval-records.ts`.

### The request row

Written by the DeepCRM dispatch branch when the answer is `input_required`,
through `createApprovalRequestOnce` (lock key `deepcrm:<runId>:<toolCallId>`,
`matches` on `toolName` + `argsHash`, so a redelivered job finds its request):

```ts
ApprovalRequest {
  action: 'deepcrm.tool.continue',
  organizationId, projectId, teamId, channelId, runId, agentId,   // requesterId = agentId (the existing CHECK)
  toolName: 'crm_merge_records', toolCallId, argsHash: sha256(canonical args),
  reason: <the elicitation message, DeepCRM's words>,
  requiredApproverRole: null,
  requiredApproverUserId: kind === 'confirm' ? person.userId : null,
  expiresAt: kind === 'confirm' ? now + 14 min : now + 23 h,     // inside DeepCRM's own TTLs
  context: {                                                       // what a person sees
    deepCrm: {
      kind: 'confirm' | 'approval',
      message: string,                 // DeepCRM's elicitation message
      tool: 'crm_merge_records', exposedName: 'mcp_crm_merge_records',
      requiredRole: 'admin' | 'owner' | null,
      requesterUserId: person.userId, requesterName: null,
      agentName: string, teamId: string, teamName: null,
      argumentsSummary: string,        // summarizeToolInput(args), the run log's own summary
    },
  },
  resumeState: {                                                   // server-only (ApprovalResumeStateSchema)
    actorContext, args, interactive, messageId,
    deepCrm: {
      instanceId, registryEntryId, descriptorFingerprint,
      tool, exposedName, args,                                     // the frozen arguments
      requestKey: 'confirm' | 'approval',
      requestedSchema: Record<string, unknown>,                    // the elicitation's requestedSchema
      requestState: string,                                        // the AEAD blob, echoed verbatim
      externalOrgId, externalTeamId,
    },
  },
}
```

`ApprovalResumeStateSchema` gains the optional `deepCrm` block;
`ApprovalContextSchema` (what the card reads) gains the optional `deepCrm`
block. Nothing else in the row changes.

Requester and team names are nullable response projections, not saved approval
snapshots. The authorized API reader loads them from the current exact-team UOA
boundary; resumed work re-reads the requester through its original scoped person
reader. Historical copied labels are included in the reviewed authority cutover.

### The run parks

The dispatch returns `pendingApproval` exactly as the builtin gate does
(`buildApprovalSuspensionResult`), so `prepareApprovalSuspend` writes the
checkpoint (`approval_required`) and `suspendRunForApproval` posts the
`approvalGate` card, raises the alerts, sets `waiting_approval` and publishes
`approval.needed`. The model's last tool result before the park:

- approval: *"DeepCRM needs an approval for crm_merge_records: "<message>".
  It was posted in this conversation for a team admin; this run is paused
  until they decide (up to 23 hours). Do not call the tool again for the same
  change."*
- confirm: *"DeepCRM needs <person> to confirm crm_attribute_archive:
  "<message>". It was posted in this conversation; this run is paused until
  they answer (up to 14 minutes)."*

**Approver alerts.** `createApprovalUserAlerts` takes `requiredApproverUserId`
(confirm: the person) or, for an approval, an explicit `approverUserIds` list
Nessie computes as the team's organisation owners and admins minus the
requester (local `OrganizationMember` rows of the team's members). That list
is who is *told*; who may *press* is decided at resolve time from the presser's
live UOA team role, below — a local role can lag UOA, and the card says who
may approve in words. Card placement is `resolveApprovalCardTargets` as today:
the origin thread, plus each told approver's own Personal Assistant
conversation when they cannot read the origin channel.

### Who may press — the resolve check

`resolveApprovalRequest` (`api/src/services/approvals.ts`) gains a per-action
predicate step between `ALREADY_RESOLVED` and `EXPIRED`, for
`deepcrm.tool.continue`:

| Kind | Check | Refusal |
|---|---|---|
| both | the caller has `actionContext.uoaIdentity` with `tokenVersion !== null` for the request's `externalOrgId`/`externalTeamId` | 401 `DEEPCRM_SIGN_IN_REQUIRED` — "Sign in with UnlikeOtherAI in <team> to answer this." |
| confirm | `requiredApproverUserId === actor.actorId` (the existing `APPROVER_REQUIRED` check) | 403 `APPROVER_REQUIRED` |
| approval | `actor.actorId !== context.deepCrm.requesterUserId` | 403 `DEEPCRM_APPROVER_MUST_DIFFER` — "You asked for this change; a different team admin or owner must approve it." |
| approval | `uoaTeamRoles[externalTeamId]` (or the org owner role, `isAdminActor`'s owner arm) satisfies `requiredRole`: `owner` needs owner; `admin` needs admin or owner | 403 `DEEPCRM_APPROVER_ROLE_REQUIRED` — "A team admin or owner approves this." / "Only a team owner approves this." |

The existing `SELF_APPROVAL` check compares `requesterId` (the agent) with the
actor and never blocks a human; the DeepCRM check above is the one that does.

### The effect — resume as the presser

`runApprovalEffect('deepcrm.tool.continue')` calls `resumeRunFromApproval`
with the presser's identity, which `resumeSuspendedRun` carries into the
continuation run:

```ts
actorContextExtra: {
  approval: {
    approvalId, approvalProof: approval.continuationToken,
    approverId: actor.actorId,
    approverIdentity: actor.actionContext.uoaIdentity,     // new optional field on AuthorizedActionContextSchema.approval
  },
},
resumeActorContext: resumeState.actorContext,              // the parked run's actor, as today
resumedByUserId: actor.actorId,
preparedToolCalls: [{ id: `approval:${approvalId}`, name: resumeState.deepCrm.exposedName,
                      arguments: resumeState.deepCrm.args }],
deepCrmContinuation: { approvalId, decision: 'approved' | 'rejected', note },
```

`RunExecuteJobPayloadSchema` gains `preparedToolCalls?` (the shape
`preparedLoopInput` already builds for a card press) and
`deepCrmContinuation?`. A rejection resumes the run too, with the same
prepared call and `decision: 'rejected'` — the model must learn the answer in
the context it was working in, and DeepCRM must record the rejection.

### The worker re-issues once, before any model turn

`agentic-loop` already executes `preparedToolCalls` first. The DeepCRM
dispatch branch, seeing `toolCallId === 'approval:<id>'` and
`actorContext.approval.approvalId`:

1. `consumeDeepCrmApprovalProof(prisma, { approvalId, runId })` — one
   conditional `UPDATE approval_requests SET proof_consumed_at = now() WHERE id
   = $1 AND status IN ('approved','rejected') AND proof_consumed_at IS NULL
   AND continuation_token = $proof RETURNING resume_state, status,
   resolution_note` (`packages/team-admin/src/policy-check.ts`, beside
   `consumeToolApprovalProof`). Zero rows → the result *"This approval was
   already used."* and nothing is sent — a redelivered job re-issues nothing.
2. Re-read the registry row and its fingerprint (the existing fresh check). A
   row gone or changed → resolve the approval `expired` with note
   `tool_changed`, answer the model *"DeepCRM no longer offers this tool as it
   was; the approval could not be used."*, done.
3. Build the continuation: `inputResponses = { [requestKey]: decision ===
   'approved' ? { action: 'accept', content: kind === 'confirm' ? { confirmed:
   true } : { approved: true, ...(note ? { note } : {}) } } : kind ===
   'approval' ? { action: 'accept', content: { approved: false, ...(note ?
   { note } : {}) } } : { action: 'decline' } }`; `requestState` echoed.
4. Sign as the presser: `agentToolCallHeaders({ identity:
   approverIdentity, team, audience, tool, args: frozenArgs, requestId,
   provenance: { agentId, runId: <this continuation run>, toolCallId:
   'approval:<id>' } })`. The context's `sub` is the presser, the delegation
   is theirs, the agent provenance is the agent's — DeepCRM's F6: the write's
   actor stays the agent, `on_behalf_of` records the approver for this one
   write.
5. `callInstanceTool({ …, args: frozenArgs, continuation: { inputResponses,
   requestState } })`.
6. A declined `confirm` sends nothing (DeepCRM's confirmation expires on its
   own; nothing was recorded to reject) and answers the model *"<Person>
   declined: <message>."*
7. The answer goes to the model as any DeepCRM answer does: the result
   (`complete`), a rejection as DeepCRM's `POLICY_DENIED { detail:
   "approval rejected" }` with Nessie's line *"Rejected by <name>: <note>."*,
   or an error. A second `input_required` (DeepCRM re-issuing the elicitation
   because the arguments changed) is treated as a fresh request — a new row,
   a new card — with the model told the earlier approval did not apply.
8. Usage and disclosure as for any dispatch. The tool-effect ledger keys on
   `approval:<id>`, so the loop's own replay protection holds too.

### Failure modes

| Situation | Behaviour |
|---|---|
| DeepCRM unreachable on the continuation | the prepared call fails: *"DeepCRM did not answer; the approval by <name> stands for <n> hours — ask again and I will retry."* The proof is consumed, so the retry is the model calling the tool again: DeepCRM answers a fresh `input_required` whose `requestState` names the same pending approval (DeepCRM refreshes an existing pending `(action, argumentsHash)` row) → a new Nessie request, which the same approver answers again. Nothing is done twice: DeepCRM's row is consumed only with the mutation. |
| DeepCRM says the approval was consumed (zero-row `APPROVAL_REQUIRED` after a lost answer) | the model reads *"DeepCRM reports this change was already applied or the approval was already used; read the record to see what happened."* — the same ambiguity class as any lost answer; DeepCRM's idempotency keys bound the damage. |
| The approver's sign-in no longer verifies at continuation time | `requester_identity` refusal to the model naming the approver; the approval is resolved (it was), the change did not happen; the model says so. |
| The team's DeepCRM is turned off while a request is pending | the authority change resolves every pending DeepCRM request `expired` with note `team_off` and resumes its run with the sentence *"DeepCRM was turned off for <team> before anyone decided."* |
| Expiry (Nessie's timer) | the existing expiry auto-rejects and updates the card; the parked run resumes as the existing `tool.invoke` expiry resumes it, and the prepared result reads *"Nobody decided within <n>; ask again if it still matters."* No DeepCRM call. |
| The presser lacks the role (a local admin who is only a member in UOA) | 403 at resolve; the card says who may approve; nothing sent. |

## The card — `ApprovalGate.tsx`, DeepCRM rows

The `approvalGate` message renders through the existing `ApprovalGate`
component; a `context.deepCrm` block adds rows. To the row, at 1280 px:

```
┌ Approval needed · DeepCRM ────────────────────────────────────────────┐
│ Approve merging 'Anna Novak' (B) into 'Anna Nováková' (A)?            │   ← DeepCRM's message, verbatim
│ Requires admin.                                                       │
│ Sales Assistant · asked by Ondrej · in DeepCRM for Sales              │   ← agent · requester · team
│ crm_merge_records   survivor_id: rec_…, merged_ids: [rec_…]           │   ← tool + argumentsSummary
│ A team admin or owner other than Ondrej approves this.                │   ← who may press (words)
│ Note (optional) [______________________________]                      │   ← approval only; feeds `note`
│                                        [ Reject ]  [ Approve ]        │
└───────────────────────────────────────────────────────────────────────┘
```

- Title: *"Approval needed · DeepCRM"* / *"Confirmation needed · DeepCRM"*
  (`approvals:deepCrm.titleApproval` / `titleConfirm`).
- Who-may-press line: *"A team admin or owner other than <name> approves
  this."* / *"Only a team owner other than <name> approves this."* /
  *"Only <name> can confirm this."*
- Buttons: Approve / Reject; for `confirm`: Confirm / Don't. Full width,
  stacked, on a phone (390 px); side by side at 1280.
- Viewer states: may press (enabled); the requester (disabled, *"You asked
  for this; someone else must approve it."*); a member (disabled, the
  who-may-press line doubles as the reason, `aria-describedby`); not signed
  in with UOA for the team (disabled, *"Sign in with UnlikeOtherAI in <team>
  to answer this."*). Standing is read from the products list's `crm.viewer`
  block (`role`, `signedIn`) so the card never offers a press the route
  refuses.
- Resolved: *"Approved by <name> · <time>"*, *"Rejected by <name> · <time>"*
  with the note beneath, *"Expired after 23 h — nobody decided"*,
  *"Confirmed by <name>"*, *"Declined by <name>"*, and the two terminal notes
  `tool_changed` (*"DeepCRM changed this tool before anyone decided"*) and
  `team_off`.
- Aria: the card is `role="group"` with `aria-labelledby` its title; the
  message is the first paragraph; buttons carry the reason through
  `aria-describedby`; the note field is labelled *"Note (optional)"*.
- Realtime: `approval.resolved` updates every copy of the card (existing
  `updateApprovalCardsStatus`).

Where the approver cannot read the origin channel, their Personal Assistant
conversation holds the same card (existing rule); it says *"In #<channel>, for
<agent>"* above the message so they know where the change lands.
