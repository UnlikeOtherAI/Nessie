# Provider-linked calls + ringing


Calls are provider links, never an embedded Jitsi media surface: an owner or
admin selects each target team's Google Meet, Jitsi, or (when Microsoft
sign-in is configured) Microsoft Teams provider on that team's page (`/admin/teams/:teamId`,
General); the caller popup links its provider label to Admin › Teams for that
same audience. A channel call creates that
link then rings each invitee. Realtime publishes one
message per audience — one channel update and separate user-scoped incoming
rings — because combined scopes leak/replay incorrectly. Native and browser push carry
only an internal call path/id, never an external meeting URI; the client loads
the call under the recipient’s authenticated selected-team session before opening the provider link.
Realtime incoming rings are content-free call/channel/revision hints. They never
store a caller profile or provider URL; cold and resumed streams both hydrate
through the same authorized call read before displaying or ringing. Browser Accept is a real anchor (or
a synchronous user gesture in a shell), never an asynchronous `window.open`.
While the response is pending the opposing action is disabled. If the response
fails, the recipient can retry that same action. Retrying Accept only records
the answer. Join call remains a separate way to open the meeting. An unanswered
notification or a retry closes when the invitation expires or a newer terminal
event arrives, even if the notification opened before the event stream did.
An answered invitation can still offer Join while the meeting is active.
A terminal meeting event removes that link and releases the next invitation,
even when the answer arrives late. Track the meeting revision separately
from the invitee’s response so an acceptance alone never closes a live meeting.
Keep every verified stream invitation eligible to ring until it expires or ends.
Only the invitation on screen can make a sound. Opening a push alone stays silent.
An answer silences its own ringtone immediately. If a different invitation takes
its place, a late response cannot disable or replace that invitation's controls.
`meeting_link_create` and `call_start` are PA-only builtins: they re-read the
acting member and call the same `@nessie/team-admin` functions as the
routes; `call_start` preserves the run’s original organisation and selected team
and stamps `Call.createdViaAgentId`. Naming another channel never adopts its tenant.

`createCallLinkForTeamUser` (`packages/team-admin/src/call-links.ts`) takes a
required `organizationId` — the caller's own tenant, never derived from the
target team, because `Team` carries no `organizationId` of its own and a team
in another organisation must be indistinguishable from one that does not
exist (`CallLinkError('TEAM_NOT_FOUND')`). `CreateCallLinkInput.entitlement`
states how the caller earned the right to mint the link, because the two
callers reach a team differently: `'team_member'` is `POST
/api/v1/messaging/meetings/links` and `meeting_link_create`, which both name a team
directly and require current canonical selected-team membership for a bound
organisation, or a live `TeamMember` row in local mode; `'channel_member'` is
`call_start`, which names a channel and inherits `startCallForUser`'s already
narrower channel-membership check, so re-requiring `TeamMember` here would
refuse calls the channel route allows.

A Teams link is a Teams meeting the caller organises: `POST /me/onlineMeetings`
for one hour with the caller's own Microsoft `teams.meetings.create`
permission, selected through `selectUserMicrosoftConnection`
([Microsoft 365](microsoft-365.md)). `isCallLinkProviderConfigured` answers
true once `NESSIE_COMMS_MICROSOFT_CLIENT_ID` is set. A missing account, a
missing or blocked permission, a dead grant or two accounts are the typed
`MICROSOFT_NOT_CONNECTED`, `TEAMS_SCOPE_MISSING`, `MICROSOFT_REAUTH_REQUIRED`
and `MICROSOFT_ACCOUNT_AMBIGUOUS`; a Graph refusal (a personal account
included) is `TEAMS_LINK_FAILED`. The call dialog's button for each opens the
Microsoft 365 page. When Google cannot select one of several connected
accounts (`GOOGLE_ACCOUNT_AMBIGUOUS`), the dialog links to Connected accounts.
When several accounts are connected, web, iOS and Android label the action
**Connected accounts** for Google and **Manage Microsoft 365** for Microsoft.
Keep **Connect Google** and **Connect Microsoft** for missing accounts.
The calls fixture covers `?scenario=start-google`, `start-microsoft` and each
provider's `-missing` variant. Verify the link without starting a sign-in.
An uncoded transport failure uses the generic start failure message.

Closing the caller window leaves the live call available. The conversation
header reopens the controls for the caller and for anyone who accepted an
active call. Only the caller can cancel ringing. The caller or an accepted
invitee can end an active call. The banner opens the meeting directly.
The web, iOS and Android send `POST /api/v1/messaging/calls/:callId/end`
for the meeting in the open controls. A delayed request or retry for an ended
meeting returns `409 CALL_NOT_ACTIVE` and leaves a replacement untouched.
The channel-level DELETE remains for older clients. Updated clients never
fall back to it because it targets whichever meeting is live on arrival.
On the web, a successful cancellation, end or terminal event removes the matching Join
target immediately, before a fresh channel read. A late result for another
call or an earlier revision cannot retire a newer meeting.

A failed refresh alone leaves the last confirmed meeting and its controls
available. A successful empty read or loss of channel access removes them.
If End confirms the call is no longer active, remove that meeting immediately
even if the next read fails. Cancel can also race with someone answering.
Read the room again before deciding whether to offer End in that case.

This is the calling of *people into meetings*; calling the Personal Assistant
by voice is a different subsystem —
[docs/standards/voice-calling.md](voice-calling.md).

## UOA authority and human labels

For bound organisations, call creation and meeting-link creation require the
original carried human authority in the exact selected team. The caller reads a
canonical team audience before provider work, then consumes the opaque audience
receipt and original custody under the call transaction. Explicit channel-member
grants remain necessary; local membership or role rows cannot authorize bound
callers or invitees. Provider HTTP runs outside product locks. Authenticated call
transitions consume original custody again under the call lock.

Call records contain stable human references. The API projects nullable caller,
invitee and participant names through its app-owned person display resolver under
the current request’s original identity. It prepares display reads before a
mutation, so a directory outage cannot appear after a committed action. Missing
permitted names use the existing localized Unknown user presentation; outages
remain retryable errors. Timeout notices store the generic “Missed call”; alerts
retain the stable caller reference for authorized response-time projection.

Browser action tokens use v3 and bind the exact call instance and invite row,
issuing revision lower bound, target digest, organisation/team/user, browser
subscription ID, original registration/source digest and absolute expiry. They
are issued only after endpoint admission. Redemption re-prepares that endpoint’s
captured proof through the same app-owned authority factory, then locks and
rechecks the subscription, call target, still-ringing invite and original custody
before changing it. Renewal, a later login, expiry and revocation cannot adopt
an old action. Another invitee’s response may advance the global revision without
invalidating a different still-ringing invite. No proof or subscription secret is
placed in the token. Browser Accept opens the authenticated call doorway.

Focused verification: [Calls authority and presentation](../testing/calls.md).
