# Provider-linked calls + ringing

The admitted `GET /api/channels/:channelId/call` resolves nullable caller,
participant and invitee names through the shared UOA historical-person reader,
using the call channel's original organization and current original viewer
proof after the existing selected-team/channel visibility gate. Target-only
404 keeps stable person references; viewer refusal is 403 and dependency outage
is retryable 503. No stored name, directory entry or newest account link is a
fallback. Bound human/group DM captions are structurally generic, while standard
room and agent-home captions remain product-owned. Call IDs, revision, status,
times, participants, invites, provider, room and meeting URI are unchanged.

The pure call query/mapper carries product facts and neutral human references,
without User profile joins or profile I/O inside transactions. Authenticated
mutation acknowledgements add optional local/neutral display after commit:
bound names stay neutral without external reads; genuine no-IdP names remain
local. Optional display failure keeps the accepted product outcome and a generic
caption, while a proven foreign original organization remains forbidden. Signed
invite-action responses remain 204 and retain their existing token authority.

The shared `startCallForUser` create result reads scalar invites/participants
without `startedBy.displayName` or nested invitee/participant `User` relations.
REST consumes it through the neutral `mapCallRecord` and optional post-commit
local/neutral projector; the PA tool consumes only call ID, URI, provider and
status. Invite/participant scalar facts and their existing result order remain,
as do transaction membership guards, provider link creation, room/state/revision,
IDs and atomic timeout/ring jobs. Genuine local no-IdP display still comes from
the existing post-commit path. The channel-label read, realtime publishers,
push dispatch and background membership authority remain outside this
minimization; their remaining copied profile/caption fields stay open.

The focused source regression is `test:call-start-facts` on `@nessie/team-admin`
through normal Turbo `^build`, with exported `DATABASE_URL`, `TZ=UTC` and the
hosted test ring. It exercises the actual start producer with a scoped Prisma
fake, rejects profile relation selection and retains scalar invite order,
membership rechecks and timeout/ring job payloads. It is not PostgreSQL or live
provider proof. On frozen `651d47d43` (exact reviewed parent `8c4eed5af` tree),
the focused case passed 1/1 with zero skips and API-filtered production typecheck
passed 36/36 tasks, covering the shared/REST/worker dependency chain. Tests are
outside that production typecheck. Exact logs and scope are in
[the identity ledger](../testing/identity-boundaries-evidence-20261014.md#shared-call-start-result-minimization-verification--2026-10-15);
prior call suites were not repeated.

The existing Admin incoming/caller dialogs, banner and call hooks must read
the admitted DTO before presenting copied incoming-event person/DM-caption
fields; null caller presentation must not hide the existing call controls.
The incoming-event caller-name type is nullable for that existing DTO reuse.
The publisher and persisted realtime/push profile copies are unchanged and
remain explicit open N03 writer work; this read cutover does not accept them.

`test:call-person-display` runs through Turbo on API and schemas with an
exclusive migrated `DATABASE_URL`, `TZ=UTC` and hosted test encryption ring.
The focused gate passed 11 API and 1 schema case with zero skips on 269da1aa9
(exact tree of reviewed parent d5ea98ea5): nullable/former/404/refusal/outage,
original provenance, pure/no-external-I/O acknowledgements, product/local labels,
actual admitted GET and cancel over PostgreSQL, plus existing call state/token
regressions and the nullable event contract. New PostgreSQL fixtures clean up
only after success, retain stable IDs on failure and always disconnect. API
typecheck passed 36/36 tasks on that same freeze. Exact server results are in
[the identity ledger](../testing/identity-boundaries-evidence-20261014.md);
Admin incoming concurrency/ring/rendered verification remains separately scoped.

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

For UOA-bound interactive readers, incoming stream frames prove delivery only.
Both live and replayed rings stay undisplayed and silent until the current
channel-call GET admits the viewer and supplies nullable canonical people and
the channel caption. Terminal frames and replacement incoming requests fence
late reads without advancing the SSE cursor a second time. Per-call
verification attempts also fence repeated delivery of the identical SSE ID,
so an older successful read cannot survive a newer refused read. Presentation and
late action completions belong to the current account, team generation and
session. Local instances retain their existing event-authoritative behavior.
URL intent reads share that attempt sequence with SSE verification; only the
current attempt may present a deep link or initiate its accept action.
Start/cancel acknowledgements retain structural action success; bound callers
refresh the existing active-call query before showing its roster, without
inserting ACK people into that cache. Missing names render the shared unknown
user label; the call banner and Join action remain reachable with a null name.
Calls remain outside the persisted read-query allowlist.

Focused frontend verification is Admin `test:call-readers` through Turbo with
`DATABASE_URL` exported; `test:e2e:call-readers` is local and headless only.
Evidence and the limits of the controlled fixtures are recorded in
[admin audit remediation](../testing/admin-audit-remediation.md).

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
