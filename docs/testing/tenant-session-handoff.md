# Browser team-entry handoffs

The selected-account contract and tenant admission remain owned by
[multiple accounts](../deployment-modes-and-auth-spec/multiple-accounts.md) and
[team hostnames](../standards/team-hosts.md). These checks cover modern named
refresh cookies crossing the browser's origin-local storage boundary.

Run the focused server and admin unit gate through Turbo with `DATABASE_URL`
exported, plus `TZ=UTC` and the hosted-mode encryption fixture described in
[testing](../standards/testing.md):

```sh
pnpm exec turbo run test:tenant-handoff --filter=@nessie/api --filter=@nessie/admin --filter=@nessie/team-admin --concurrency=2
```

The server cases cover signed purpose, expiry and exact Origin, cookie and
bearer session/provider agreement, human actors, sibling-team membership,
wrong account/family/session, user-wide revocation, session revocation and ended
refresh families. The focused cases use scoped Prisma fakes and mutate no
shared database state. Also run the existing `test:auth-refresh` API Turbo gate
to verify ordinary UOA rotation/replay and real database family races.
Explicit entry accepts a recent predecessor only through the ordinary refresh
validator's cryptographic replacement chain and 60-second grace. It never finds
an arbitrary live family row to authenticate with. Temporary authority and
address lookup failures retain the selector for retry without rotating cookies.
The entry and address fixtures keep an outage active through the full bounded
GET retry budget. Separate cases recover after one failed read and verify the
same stable target reaches ordinary refresh consumption once. Persistent entry
outages leave consumption and cookie writes at zero. Definitive refusals and
organisation/team creation POSTs remain single-attempt failures; a later
scripted success cannot cause a retry of those mutations.
Handoff issuance uses that same read-only replay validation when a concurrent
refresh leaves its request carrying the predecessor. The bearer must still match
the verified descendant's user, session and provider, and tenant membership is
checked as before. Issuance neither rotates nor extends replay protection or
revokes a family; outside-grace and invalid chains receive no handoff.

Handoffs answered inside the sign-in chain have their own cases in the same
gate. `browser-handoff.test.ts` covers the shared service: a held team path,
team host, sole-team root and portal root, each proof naming exactly what was
verified; an original anchor preserved as `fragment=`; and no answer — never an
error — for unheld, malformed, foreign, credential-bearing, `http:`,
unaddressable or UOA-unavailable targets and non-UOA sessions. It also proves a
switched team's `/channels` address and that a proof for session A does not
match session B. `auth-login-browser-handoff.test.ts` runs the real UOA
exchange route: its `tenantHandoff` proof carries the exchanged session, the
exact family the exchange chose, the slot and the verified team; every refused
target leaves an otherwise identical sign-in. `tenant-handoff-redemption-postgres.test.ts`
redeems proofs through `POST /api/auth/refresh` against the database: the proof's
team comes back as `tenantTeam` with its signed `tenantTeamPath`, a portal proof answers none, B's cookie cannot
redeem A's proof, and a completion asked for `tenantHandoff` binds it to the
family and session it rotated.

A sign-in that finishes on the team's own address
([team hosts](../standards/team-hosts.md#sign-in-finishes-on-the-teams-address))
has `api/test/uoa-team-sign-in.test.ts` (the declared template, the redirects a
sign-in may ask for and a code may be exchanged with) and
`api/test/auth-login-team-arrival.test.ts` (the exchange route answers the team
and no handoff) on the server, and `admin/test/team-sign-in-arrival.test.ts`
with the `sign-in` cases of `incoming-session-restoration.test.ts` in the
admin. The tenant launch and return test runs with `URL.canParse` removed,
as on Chrome 113. It checks that the provider opens and the callback restores
the requested team screen. The browser journey's `team-arrival`, `team-arrival-return`,
`team-arrival-another` and `team-arrival-fallback` scenarios drive it through
the real login screen: one document from the provider to the team, the
exchange sent from the team's address with that address, and no handoff, team
or address request.

`team-arrival-return` is also the journey for
[a sign-in that starts on the address a person opened](../standards/team-hosts.md#sign-in-starts-on-the-address-a-person-opened):
signed out on a team screen, Sign in opens the provider with nothing between,
the authorize request is sent from the team's address naming its organisation
and its team, and the code comes back to the screen that was asked for.
`team-arrival-held` is the same screen in a browser already signed in to that
organisation: the door lists the sign-in, Continue carries it to the address
with one slot refresh, and the screen opens in the same document with no
authorize request, exchange, handoff or other document. `team-arrival-another`
presses Add another account beside it: the authorize request carries
`prompt=select_account`, and the completed sign-in ends no other
(`DELETE /api/auth/session` is never sent). The unit cases are the two "a
tenant address …" tests in `admin/test/team-sign-in-arrival.test.ts`, the
account lists in `admin/test/signed-in-teams.test.ts`, and signing out of every
sign-in a person holds in `admin/test/account-slots.test.ts`.

The local headless browser journey is:

```sh
pnpm --filter @nessie/admin test:e2e:tenant-handoff
```

The `tenant-switch*` cases drive an authenticated browser from Rafiki's tenant
through canonical authorization into UnlikeOtherAI's tenant in a different UOA
organisation, with distinct local org, project and team IDs throughout the
destination's fixture data and session claims. Account A starts
on the source while canonical storage holds unrelated account B. The fixture
answers `/me` from the actual presented bearer, never from a global team flag.
It asserts one source switch refusal and no repeated canonical switch, the
selected source bearer and slot on recovery, a source-user pin in pending PKCE,
fresh exact-target authorization and one destination handoff. A reload must keep
the same person, slot and target team. Every case rejects source revocation.

Select these cases with `NESSIE_TENANT_HANDOFF_SCENARIOS`: `tenant-switch`,
`tenant-switch-cancel`, `tenant-switch-refused`, `tenant-switch-no-membership`,
`tenant-switch-hostgate`, `tenant-switch-address-null` and
`tenant-switch-stale-lookup`. Cancellation and exchange refusal retain A without
restarting authorization. Missing membership prevents authorization and handoff;
an unavailable address fails on the source. Automatic host-gate recovery also
preserves A across canonical entry. The stale-lookup case adopts B through the
real storage-event recovery path while A's target lookup is held, then verifies
that its delayed answer cannot authorize or restore A over the new selection.

For matching baseline captures, run the same harness and API fixtures against
the base UI with `NESSIE_TEAM_SWITCH_BEFORE=1`; this flag changes expectations,
not the served application. Successful baseline switches must show the extra
canonical refusal. Base automatic host recovery instead captures its lost-source
account error. A base null-membership return attempts a refused premature
handoff; the final UI must make no such attempt.

Both 1280px and 390px runs capture the source app and picker where present,
source switch wait, source handoff wait, canonical source restoration, canonical
team opening, provider, callback team opening, destination team opening, target
app and reload. Refusal, cancellation, missing membership, address failure and
stale lookup capture their terminal screens in place of the successful tail.

Selecting a row immediately covers the source with the shared opening card,
using that row's label and picture snapshot through the switch, address lookup
and handoff wait. A failure releases the card and leaves the existing picker
error usable. Document navigation keeps the card through departure; an in-app
or native route releases it. Browser Back clears the abandoned card without
letting an older completion dismiss a newer attempt. The local UI regression
`team-opening-lifecycle.test.ts` covers these presentation ownership rules;
the browser journey verifies them with real source and destination screens.
The entry stage draws the source wait; a blocking overlay that draws nothing
owns modal accessibility, focus trapping and focus restoration for it
(`TeamOpeningOverlay.tsx`). Retiring an opening also invalidates its
asynchronous address, handoff and authorization navigation, even if the selected
account has not changed.
Automatic recovery begins behind the waiting card because the previous team's app
must never mount there. Final loading messages must be centered in the viewport;
manual source waits also show the chosen team's heading and hide the picker.
An address refusal removes that card and restores an enabled team choice.
Baseline captures retain the actual earlier layout. Files include explicit
`before` or `after` and viewport labels. JSON evidence contains only scenario,
the pass/fail result, document/resource origins/paths, counters and screenshot
names, with no query strings, fragments, browser storage, headers, OAuth material
or tokens.

The separate `organisation-root` case returns a signed-in account to an
organisation root holding multiple teams. Its membership resolver deliberately
answers `{ team: null }`: this is a valid portal destination, not a missing team
path or a reauthorization target. It must receive one source-bound handoff and
show both held teams without starting SSO. Screenshots capture its Sign in door,
the authenticated portal and a reload that needs no further handoff, in both
the base and final UI.

The homepage-to-app regression runs both actual applications, with synthetic
answers only at the HTTP API/provider boundary:

```sh
pnpm --filter @nessie/admin test:e2e:landing-entry
```

It starts this worktree's admin on its resolved port and a separate website
server (`NESSIE_LANDING_ENTRY_WEB_PORT`, default 5481), refusing occupied ports.
Two named HttpOnly accounts and an unrelated legacy cookie exist at the API
origin. Healthy cases start with empty browser storage or a conflicting account
on both app origins. A normal click, keyboard activation and new-tab activation
must adopt the clicked account, enter the exact team, redeem one final handoff,
and preserve the selection on reload without another login. The canonical
loading state cannot expose a sign-in form or race into the previous team.
Other cases cover a throttled selector, ended source, genuine target
reauthorization, and cancellation without restarting authorization. Wrong-subject
and cancelled authorization also continue through a deliberate second homepage
click. That retry must send `prompt=select_account` while retaining the exact
team hint, expected target, source bearer and account slot. Neither failure nor
reload may authorize again automatically. Every case rejects session revocation
requests, including logout and `DELETE /api/auth/*`, and asserts zero attempts.

Successful journeys hold the incoming tenant redemption long enough to capture
`tenant-opening` at both widths. The known handoff shows the waiting card
without words, a Sign in button, a completion message or a mounted app: the
session is still being restored, above the appearance boundary. Targeted
provider completion says “Opening your team…” on the same card. The journeys
wait for the card's status region, which only the app draws; `index.html`'s
first paint has the card without it. These holds cover the canonical entry,
provider exchange where required, admitted handoff and destination redemption;
the final app and reload are captured after the holds release.

Only explicit incoming session restoration owns the pending canonical wait.
An ordinary tenant Sign in action must still expose login while an ambient
`/me` request is stalled; the `entry-stalled` recovery journey proves that door
remains reachable before and after the tenant timeout.

`NESSIE_LANDING_ENTRY_SCENARIOS` and `NESSIE_LANDING_ENTRY_WIDTHS` narrow the run;
the defaults cover all scenarios at 1280 and 390px. Set
`NESSIE_LANDING_ENTRY_EVIDENCE` to an absolute durable output directory.
`NESSIE_LANDING_ENTRY_BEFORE=1` runs the same journey against the base revision
and captures its direct-link refusal, then follows the tenant Sign in action
through canonical login, manual provider authorization, the base completion
screen, handoff, incoming tenant wait, the actual team and reload. The baseline
uses an ordinary bearer-free login with no expected target or team hint, a
resolved organization and its own fresh account slot. It never gains the new
homepage entry contract or issues a handoff before manual sign-in. Baseline
continuation succeeds manually even for scenario names that exercise refusal or
cancellation in the final implementation. Screenshots cover every held state and
the surrounding screens in order. The JSON report records
only document origins/paths and counters, never proof or OAuth query values.
This suite is local-only. The old public website link test's substituted
destination HTML is not evidence of authenticated entry.

Use this worktree's normal `NESSIE_ADMIN_PORT`/`NESSIE_API_PORT` resolver and
an available pair. It starts the actual Vite admin, verifies readiness and
stops its own server afterward. Synthetic HTTPS origins serve that actual
admin through intercepted requests; the API boundary supplies fixtures.
The shared asset proxy bounds source requests separately from Vite's optimized
dependencies, whose responses may wait for the source crawl. Failure reports
include pending and failed resource origins/paths without query values.
Two modern HttpOnly cookies exist only at the synthetic API origin. Initial
bearer/slot storage is injected only at the canonical source origin except for
the explicit stale-session and wrong-account cases at the destination.

At desktop and phone widths the original handoff scenarios prove: a team-picker switch
reaches the verified tenant; a signed-out tenant's Sign in action returns via
the already authenticated canonical origin; and an invalid incoming proof
never restores an unrelated account saved at the destination, including after
reload. A throttled return honors `Retry-After`, then revisits the canonical
origin for a fresh proof instead of retrying the expired 60-second proof.
Interactive reauthorization uses the canonical callback and verifies the target
before issuing any handoff. Cancelling keeps the source session and clears the
return without restarting sign-in. A stale destination session follows that
same canonical recovery before receiving the selected account. Shared browser
entry at `nessie.works` also retries an unavailable team address and keeps the
requested profile route when it reaches `/<team>/settings/profile` on the
organisation subdomain. A delayed return-address lookup keeps shared entry closed
until validation finishes; its active-team redirect cannot win that race. The API remains one origin. The scenarios assert the
exact selected slot, one redemption under StrictMode,
and fragment cleanup before screenshots. No proof is written to screenshots
or diagnostic output. Server cryptography and live UOA authority remain the
server gate's responsibility; the browser fixture makes no live provider call.

The `first-paint`, `direct-handoff`, `direct-handoff-host-race`,
`direct-handoff-path-mismatch`, `switch-handoff` and `shared-sign-in` cases
(`direct-handoff-flow.mjs`) cover the sign-in chain carrying its destination.
`shared-sign-in` signs in at `/login` with no return: the exchange must send
`activeTeamHandoff: true`, the answered `tenantHandoff` must produce exactly one
document navigation straight to the team, and the shared entry must ask for no
address or proof and never mount the shell on its way out. With
`NESSIE_TENANT_RECOVERY_BEFORE=1` it follows the base client's path, which asks
for both.
`first-paint` serves the entry stylesheet without the app and checks the static
card in `index.html`. `direct-handoff` starts signed out at
`/login?return=<team address>`, holds the return's validation and requires the
form (and a click) before it settles; the exchange must carry
`browserHandoff.targetUrl`, the callback must stay on `/login` behind the card,
and the answered `tenantHandoff` must produce exactly one document navigation
straight to the team. `switch-handoff` picks a team in the switcher, requires
`browserHandoff: true` and follows the answered URL. Both redeem a proof whose
path-bound `tenantTeam` answers the destination's team read, and both fail on any
`/api/hosts/team`, `/api/hosts/address` or `/api/auth/tenant-handoff` request.
The host-race case holds destination host resolution until after redemption,
proving the seed does not depend on router bootstrap. The incoming-restoration
unit case starts with no configured basename and refuses mismatched path,
organisation-root and unbound hints; those use the normal address lookup.
The path-mismatch browser case changes `/design` to `/research` on the same
origin, requires the latter's authoritative lookup and never renders Design.

The two renewal-refusal cases begin with a stale bearer on both origins and
an API `403 UOA_SESSION_REQUIRED` or `SSO_TEAM_REAUTH_REQUIRED`. Each origin
tries renewal once, then offers sign-in. The journey continues through the
canonical login, organization-scoped provider, callback and one handoff back
to the original project board. Use `NESSIE_TENANT_HANDOFF_SCENARIOS` to select
cases in the headless Chromium runner; `NESSIE_TENANT_HANDOFF_WIDTHS=1280` or
`390` selects one viewport (both run by default). `NESSIE_TENANT_RECOVERY_BEFORE=1` captures the base revision's wait and
30-second failure state against the base client implementation.

The `entry-stalled` case opens an organisation root with a pending `/me`;
`entry-throttled` opens a team project link with a `429` renewal and a ten-minute
`Retry-After`. Both keep progress visible during the check, offer Sign in on the 30-second timeout screen,
keep the previous team unmounted, and finish canonical sign-in with the same
organisation and destination. Reloading the destination and reopening the
tenant root then need no further sign-in. The same before-mode flag captures
the base UI without either action.

`NESSIE_TENANT_RECOVERY_BEFORE` is independent of `NESSIE_TEAM_SWITCH_BEFORE`:
use the recovery flag only for a base that lacks the tenant Sign in action.

Screenshots default to `tmp/tenant-handoff-ui`. Set
`NESSIE_TENANT_HANDOFF_EVIDENCE` to an absolute durable directory before worktree
cleanup. These UI suites are local-only and must never enter CI. The existing
`test:e2e:tenant-org-address` journey retains portal, cold-link, refused lookup
and same-host recovery coverage alongside this new origin-boundary fixture.

Launch failures retain their typed address, handoff or provider-launch stage.
Only definitive missing/unusable-session launch codes request another sign-in in
the picker. Ambiguous launch failures use the existing connection/refresh message;
a failed launch does not establish that the source server session remains valid.
No fresh-login fallback, account chooser or extra healthy-path request is added.

The focused tenant-organization suite covers actual HANDOFF_SESSION_INVALID and
HANDOFF_TARGET_UNAVAILABLE/INVALID launch codes, safe terminal Sentry capture,
original switch code/status retention, bounded elapsed time, and one terminal
event per attempt. Ordinary sign-in callers retain their original error objects.
Target-unavailable failures use the existing translated unavailable/access-changed
wording. HANDOFF_SESSION_INVALID requests sign-in without clearing local state.
The address and handoff outage browser cases return a CORS-readable typed 503,
then let the person select the team again. The retry reaches the exact target
with the original principal and slot, without adopting the canonical account.
The launch unit fixture also removes the source credential during address lookup
and verifies that no unbound canonical navigation or handoff request follows.

### Browser program approval

The `program-approval` scenario in `admin/e2e/tenant-handoff` starts on the shared
browser picker with KiloMayo active. Choose UnlikeOtherAI, complete the fixture
provider's sign-in, review Authenticator's request and allow it. The fixture
holds the membership lookup, callback exchange, proof redemption and request
read independently. It observes workspace mounts and requests across documents
and records the bearer used to read and decide the pending request. Only membership,
session and address calls may use the previous team’s bearer. The destination
can read its appearance after admission. The callback must spend its code once
even when applying the exchanged session updates the navigation providers. Callback
tests also cover another team's path on the same host and a missing prepared
handoff. The API still verifies membership and owns the decision.
