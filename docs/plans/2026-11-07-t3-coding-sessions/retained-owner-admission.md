# Retained history: current admission and missing original ownership

The current source cannot establish the original human owner of retained T3
threads. Current Nessie access can be checked, but cannot be converted into
historical ownership. Positive `RetainedOriginalOwnerPort` binding remains
blocked. This implementation does not make retained history available.

## Evidence at the pinned original revision

Read-only inspection used Git objects at
`25bf84ab07f53f141c20239c63e383823a9d5ea0`, not the working checkout's newer HEAD.
No personal database, transcript, provider account or credential was read.

| Original source | What it records; what it cannot establish |
| --- | --- |
| `packages/contracts/src/orchestrationV2.ts`, `OrchestrationV2Actor` and creation fields | `createdBy` is the literal `user`, `agent` or `system`. It is not a human identity. `creationSource` names an application surface. |
| `apps/server/src/persistence/Migrations/020_AuthAccessManagement.ts` | Pairing links and authentication sessions have subjects, roles and lifetimes. They have no original thread ownership relation or binding to a UOA subject. |
| `apps/server/src/persistence/Migrations/055_OrchestrationV2.ts` | Thread, run, command-receipt and provider-node identities are preserved. `owner_node_id` identifies an orchestration node, not a person. |
| `apps/server/src/persistence/Migrations/001_OrchestrationEvents.ts` and `OrchestrationV2/ApplicationEventSource.ts` | Actor kind and migrated application events do not add a verified human ownership relation. |
| Nessie `ExecutorT3SessionSource` / `ExecutorT3SourceRoot` | These are product routing/capture metadata. Capture and writer generations do not supply an original owner or an ownership revocation generation. |

A current T3 environment login, a copied authentication subject, local OS access,
computer administration, a current UOA sign-in or T03C's later managed-start
receipt cannot fill those missing historical facts. No ownership backfill is
performed. Native aliases continue to link distinct identities without granting
access to either history.

## Implemented canonical preflight

`@nessie/executor-manage.inspectRetainedT3ReadAdmission(prisma, actor, target)`
is a finite, metadata-only prerequisite check for the retained-history broker.
It consumes the caller's real process-local canonical human-admission carrier;
roles, serialized actors and copied proof references cannot recreate it. It
uses `sessionAccessWhere` for selected-team and per-session product access,
without an ambient project restriction or an additional administrator grant.
It never reads transcripts, requests a provider, updates viewer demand, writes
identity rows or creates an admission receipt.

The exact input contains `executorId`, `environmentId`, `threadId`,
`admittedRootKey`, `physicalRootKey` and `captureGeneration`. The query binds all
six, requires a retained T3 source, keeps active and archived identities, rejects
deleted/unknown state, and requires the current available nonconflicting root
and its admitted alias. It selects only internal session/storage references.
It repeats the canonical predicate after the first lookup and consumes human
authority again before returning. Its absolute deadline is the earlier of the
canonical read deadline and 60 seconds from entry, with elapsed-time and
backward-wall-clock checks. A later check cannot extend that deadline.

| Result | Meaning and retry |
| --- | --- |
| `denied / not_found` | The exact source is unavailable to this current caller/scope, or its mapping changed. No target details are returned. Re-resolve through ordinary authorized discovery. |
| `denied / authority_expired` | Current receipt, caller binding or freshness failed. Obtain normal current admission; do not replay the old actor. |
| `unavailable / authority_unavailable` | Current identity authority could not be checked. Retry the same finite read after recovery; it is not a revocation or permission. |
| `unavailable / original_owner_unproven` | Current preflight passed, but original historical ownership is not established. Repetition, a newer capture or a new login cannot repair this. |

There is deliberately no `allowed` result. The existing session predicate is
necessary current access, not proof of original ownership; its separate T03C
repair must be integrated before any positive composition. The repeated queries
are negative preflight fences, not a demonstrated atomic publication lease or
permanent ownership-generation fence. No granted history receipt exists here.

The public `unprovenRetainedOriginalOwnerPort` is an explicit refusal binding
for the existing capture/read port. It raises
`retained_original_owner_unproven` before invoking the supplied physical
recheck or consumer callback. It cannot recognize or approve an arbitrary
function, and it cannot read any content. It is not a qualified producer and is
not installed as a capability. The physical reader remains separately owned.

## Required composition and prospective import decision

A positive historical lease needs an independently authenticated original-human
relation to the exact source/thread, a live original-ownership generation and
revocation fence, current admission for that same person, and recognition of
the physical producer's exact held recheck function. The final callback scope
must bind actor, org/team, executor, root, environment, thread, capture,
ownership generation and `retained-history-read`; it must end at callback exit,
expiry or revocation. Recheck before content access, at each page boundary and
before publication. A serialized reference or supplied callback is not enough.
The integrated base contains neither the historical evidence producer nor the
physical recognizer export. No provisional callback-based success path is added.

If independently verifiable historical evidence does not exist, the supported
next product decision is **explicit prospective import/read admission**, with
historical ownership still recorded as unknown. It is a different authority
kind and needs an approved canonical contract before implementation:

1. A currently admitted person explicitly selects the exact admitted source and
   import scope through the shared Dev/computer-session surface. A caller's
   assertion is an import request, not proof of historical authorship. Source
   content is not disclosed merely to obtain this decision.
2. The canonical service records an independently authorized, product-specific
   import grant, retaining only stable UOA references and exact source/scope
   evidence. Do not copy profiles, roles, memberships or hierarchy. The record
   must say that historical ownership is unknown; do not reuse `managed_start`
   or fill an `originalOwner` field from today's pairing owner.
3. The existing broker authenticates that committed grant for the selected
   caller/team and exact live physical lease. Permanent grant generation and
   withdrawal fences prevent revoke/regrant, subject replacement/restoration,
   executor reassignment or source replacement from reviving an earlier grant.
   Current read freshness stays at most 60 seconds. Control, takeover, provider
   credentials and custody renewal remain separate decisions.
4. UI, WebMCP and internal/external MCP invoke that one finite canonical action
   with an idempotency key. Retries reconcile its durable decision; history uses
   the existing bounded page operations and no second transcript store. Exact
   operation/input/result and receipt schemas belong to the integrated contract
   owner. No speculative wire or tool registration is introduced here.

The parent owns that product/contract decision and the dependent composition.
This tranche does not claim that a self-declaration or prospective grant proves
historical facts, nor that current administrator authority authorizes another
person's retained content.

## Verification status

The public refusal checkpoint is
`0600d22e5ca4c6b26efda3dca688ec9a47dd25ee` on `t3/retained-owner-port`.
The private gitlink stays at the assigned `7bfc7da` base; integration is the
parent's responsibility. A Node 24.19.0 builtin-only parse probe, capped at
128 MiB, parsed four TypeScript and two JavaScript files without evaluating
modules, plus the two package manifests and Turbo's commented configuration.
The first probe incorrectly treated that existing commented configuration as
strict JSON; the corrected syntax-only probe passed. Git whitespace checks
passed. These checks do not establish type correctness or runtime behavior.

Source-only at authorship. No compiler, installation, Turbo, database suite,
server, browser, native process or provider journey has run for this change.
The authored private fixtures use the actual canonical UOA factory and actor
carrier with simulated UOA transport and Prisma storage. They cover unprepared
and serialized actors, same-person separate sign-ins, administrator non-bypass,
subject/team changes, custody revocation during lookup, capture/alias/share/
tombstone/conflict races, expiry, backward clock and unavailable authority.
These are not PostgreSQL concurrency or live UOA evidence.

Public fixtures exercise the real refusal port and prove that neither supplied
callbacks nor serialized ownership assertions reach source reads. They do not
qualify the unintegrated physical producer or a positive historical lease.
Registered commands and remaining manual flow are in the
[focused gates](../../testing/focused-gates/t3-sessions.md#retained-original-owner-boundary).
