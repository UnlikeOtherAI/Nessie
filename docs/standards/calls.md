# Provider-linked calls + ringing

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md) so
it is read when the work touches calls rather than loaded into every session.
`AGENTS.md` → "Architecture" carries the one-line summary and points here;
**this file is the rule.**

Calls are provider links, never an embedded Jitsi media surface: an owner or
admin selects each target team's Google Meet, Jitsi, or (when configured)
Microsoft Teams provider on that team's page (`/admin/teams/:teamId`,
General); the caller popup links its provider label to Admin › Teams for that
same audience. A channel call creates that
link then rings each invitee. Realtime publishes one
message per audience — one channel update and separate user-scoped incoming
rings — because combined scopes leak/replay incorrectly. Native push carries
only an internal call path/id, never an external meeting URI; the client loads
the call before opening the provider link. Browser Accept is a real anchor (or
a synchronous user gesture in a shell), never an asynchronous `window.open`.
`meeting_link_create` and `call_start` are PA-only builtins: they re-read the
acting member and call the same `@nessie/team-admin` functions as the
routes; `call_start` resolves membership from its target channel's organisation
and stamps `Call.createdViaAgentId`.

`createCallLinkForTeamUser` (`packages/team-admin/src/call-links.ts`) takes a
required `organizationId` — the caller's own tenant, never derived from the
target team, because `Team` carries no `organizationId` of its own and a team
in another organisation must be indistinguishable from one that does not
exist (`CallLinkError('TEAM_NOT_FOUND')`). `CreateCallLinkInput.entitlement`
states how the caller earned the right to mint the link, because the two
callers reach a team differently: `'team_member'` is `POST
/api/meetings/links` and `meeting_link_create`, which both name a team
directly and so require a live `TeamMember` row; `'channel_member'` is
`call_start`, which names a channel and inherits `startCallForUser`'s already
narrower channel-membership check, so re-requiring `TeamMember` here would
refuse calls the channel route allows.

Spec: [docs/plans/2026-08-30-meet-call-links-and-ringing/overview.md](../plans/2026-08-30-meet-call-links-and-ringing/overview.md).
This is the calling of *people into meetings*; calling the Personal Assistant
by voice is a different subsystem —
[docs/standards/voice-calling.md](voice-calling.md).

The shell's one incoming-call reader subscribes to the shared stream before
reading `GET /api/calls/incoming`. That complete current snapshot is scoped to
the admitted selected team, a still-ringing invite for the caller, and the
existing joined-channel predicate. It reads no call history and does not poll.
An attach or gap starts one coalesced current read; a gap arriving during an
older read requests a serialized catch-up. Live frames keep draining meanwhile.

Per-call revisions and terminal tombstones protect a snapshot from newer live
updates; an absent snapshot row only removes a call untouched since the read
started. Account/team/connection retirement aborts and discards late reads.
Transient errors retain state, while a current-collection 401/403/404 retires it. Old-publisher idless
frames use call revisions without inventing SSE ids. Neither a cold nor a
resumed notification proves that a call is still ringing: current invitation
verification precedes the dialog and sound. The existing dialog and channel
entry points remain the owning surface and doorways.

The functionality-required old API path recognizes only its exact unsupported
incoming-route receipt. It verifies announced calls through the existing channel
and current-call reads, requiring explicit joined membership (the Clients roster
when its membership flag is inherited) and the current unexpired invite. It
never treats a resource 404 as missing capability, discovers no unknown call,
and reconciles absence only for checked calls. A scoped resource 404 or the
existing channel-resource refusal retires only that checked call, so another
entitled invitation continues. A 401 or admission/unknown 403 still retires the
scope. The presented URI/profile comes
from the verified current resource. New clients still require a new server's
current-invites capability to discover calls lost beyond an old server's replay
window or cap.

Push intents reuse that exact joined-channel/invite resource proof before any
dialog or Accept request. An explicit Accept may resume the same person's
already accepted live call; it does not turn accepted history into a passive
ring. Intent reads abort on team/account retirement, and late action responses
cannot restore an old scope's dialog. Definitive current-reader refusal also
retires existing intent/action presentations through their existing scope fence.

The same global attach/gap read verifies an already presented accepted or
intent-opened call. A ringing-only collection cannot prove an accepted dialog:
reuse a current ring when present, otherwise verify that exact call through the
existing joined-channel/current-call reader. Its actual accepted invite may
retain a live accepted presentation; it never becomes a passive ring. Resource
denial retires that call's active intent/action receipts without clearing another
valid call. A read's receipt cannot invalidate operations started after it, and
newer live touches/presentation replacement win over stale results. Receipts
exist only for active operations/presentations, with no call-id history cache.

The legacy replay exception is owned by the same calls domain: the sole historical
publisher proves each call event's complete single audience. Batch current
selected-team joined-channel and invite/caller checks before replaying original
incoming or terminal invite/call payloads under their real event ids. Unknown
authority, stale presentation facts, a future revision, or malformed routing
metadata produces one reconciliation gap. No generic first-channel reconstruction
or snapshot publication on read is permitted.

Known-routing live, replay and queued call events also pass the same calls-domain
resource evaluator after canonical scope authorization. Original typed facts are
checked against current selected-team joined membership and actual invite/caller
state on every event, rather than caching a permissive answer. Ordinary channel
`call.updated` banners still reach joined non-invitees; only legacy audience
reconstruction needs the historical invite/caller restriction. One replay batch
correlates requested invite subjects with call ids, expires within five seconds,
and is cleared in `finally`. Expiry requests one gap without per-event fallback
reads. Live resource records and in-flight work are bounded to 128 calls, records
expire within five seconds, and retirement clears them. New revisions or an
uncovered invite subject require a new current projection. The generic fresh
recipient-team authority change remains with the canonical UOA owner; this typed
calls repair is not authority for other user-scoped event families.

This read reuses the existing call publisher's profile projection. It creates
no durable identity/profile copy; the inherited provider-profile mirror remains
separate authority debt. Central UOA selected-team admission and mixed-version
replay deployment remain required verification/disposition boundaries; source
implementation alone is not evidence that those boundaries passed.
