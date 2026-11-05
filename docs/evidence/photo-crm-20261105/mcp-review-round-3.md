# CRM MCP adversarial review — round 3

Base: coordinator integration `aaec1d0825` plus bounded schema parse repair
`3465d1f809`. Reviewed and edited on Windows Minis, 5 November 2026. No heavy
job or live Full Send mutation ran in this reviewer worktree.

## Exact structured write from the person's own sources

Round 2 correctly retained a private basis on canonical record DTO reads, which
omit upstream visibility metadata. It also exposed a real reachability defect:
the PA could not save explicitly requested hours from its person's own photo.
`assertTeamWriteDestination` refused even the raw human request's private scope.

The worker now owns a separate one-use CRM disclosure capability. It does not
reuse `send_message` consent or weaken the general team destination guard.
After normal registry/policy/approval gates, a bounded model judges the original
raw human request and exact canonical write. Every private conversation author
must be that person; unknown authors, another private user/space, delegated
metadata and unattended/delegated runs refuse. Values are limited to scalars
and typed opening hours, or a typed Hours field definition/update. File bytes,
file descriptors and arbitrary JSON documents cannot enter this exception.

The frozen capability is not JSON-serializable and cannot enter model arguments.
Its closure binds the original request/run, actor/UOA request, selected
team/DeepCRM authority, tool call, canonical operation and values, all supplied
revisions and current source fingerprint. It expires after 30 seconds on a
monotonic clock and is consumed before dispatch, including failed attempts.
Consumption rechecks the original human author/content, running invocation,
authority revision and exact call/source binding. Native schema/record conflict
checks and the canonical API's fresh UOA/role/grant checks remain authoritative.

Routing previously directed every write to native core tools and told a private
conversation to abandon all CRM work after a native refusal. It now names the
canonical typed product actions only when the run actually holds them, including
when native tools are unavailable. Native private refusals still stop that
native call. Typed product work may continue only through its own authorization;
no missing tool is advertised and no café-intent branch is encoded in routing.

## Independent source-gate review

The coordinator's attachment repair uses `conversationTurnLineage` and
`admitPrivateConversationLineage` rather than assigning every private file an
unknown author. DMs and system conversations retain a private channel basis.
Inherited authors and source restrictions remain additive. This permits known
owner-file input without permitting unknown or third-author file sources.

The refusal-notice exception accepts only the fixed `local_source_permission`
content plus strict server metadata, assistant role and agent attribution with
no user/on-behalf identity. It is a structural source-free receipt, not intent
classification. Attachment admission does not select message content, so that
text-only exception cannot silently declassify attached bytes. No actionable
privilege widening was found in the reviewed source delta.

## Remaining findings and verification

Private PA template/outreach/profile writes still fail the general team-write
guard. Their supported current doorways are the external human device-grant
MCP and an explicitly granted shared agent in a team-public project room whose
consumed sources fit the destination. They need a distinct exact-operation
disclosure path before ordinary private PA requests can claim parity. Schema
and profile approval is not treated as a broad share grant.

Create recovery also needs an upstream idempotency key. The canonical
`CrmRecordWriteSchema` and provider create path currently carry none. A lost
accepted response must reconcile the original create rather than repeat it;
the coordinator assigned that bounded correction to round 4.

`test:clients-management` now includes the real authorizer/handler and exact
capability fixtures, existing structural approval proofs and customer wake
guards. Diff checks passed. Compilation, focused execution and live Full Send
UI/MCP acceptance remain coordinator-owned and unclaimed here. This change
adds no visible screen; its doorways are the existing agent tools and Clients
record/Fields surfaces.

Coordinator review identified three proof gaps, corrected before broadening
the exception: a deleted original request now refuses both before and after
the model judgement; consumption requires the context controller's current
source-receipt capture/admission rather than only comparing in-memory hashes;
and target identity comes from a fresh canonical CRM read. Updates bind the
permitted native display name/id/revision and object schema in the judgement
and re-read them at dispatch. A changed native anchor or revoked read/source
grant refuses. The read uses its own `clients_crm_read` registry/grant admission.
The existing nested-worker authorizer was separated along its ownership seam
to keep the touched main-loop module within the 500-line limit; its tool ceiling
and absence of live-person/identity grants are unchanged.

Target evidence includes only the authoritative object identity/revisions and
definitions of the exact mutated field keys, plus a permitted record label/id/
revision for updates. The full native schema remains canonical API validation
input. A wide-company fixture with 200 unrelated large JSON definitions checks
that a normal typed-hours proposal remains below 5 KiB; operation values are
never truncated to make a proposal fit.
