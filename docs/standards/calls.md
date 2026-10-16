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
Transient errors retain state, while 401/403/404 retire it. Old-publisher idless
frames use call revisions without inventing SSE ids. Neither a cold nor a
resumed notification proves that a call is still ringing: current invitation
verification precedes the dialog and sound. The existing dialog and channel
entry points remain the owning surface and doorways.

This read reuses the existing call publisher's profile projection. It creates
no durable identity/profile copy; the inherited provider-profile mirror remains
separate authority debt. Central UOA selected-team admission and mixed-version
replay deployment remain required verification/disposition boundaries; source
implementation alone is not evidence that those boundaries passed.
