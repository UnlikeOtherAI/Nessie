# Organisation and team address evidence

Actual UI captured headlessly on Maxis; the manifest records capture revisions by journey.
Organisation captures use base `d2eedca7ec` and implementation `b18c2f1e32`; their surfaces are unchanged.
Website captures use the web source from integrated base `c004348f7c` and final `7beaebb0b3`.
Original handoff baselines use `d2eedca7ec`; renewal baselines reuse the actual final captures
from `4cbc39d4b4` on main. All handoff After images use the integrated `7beaebb0b3`.
API and identity-provider replies are fixtures. Provider screenshots show the fixture, not live UOA.
Each pair uses matching viewport, theme and state. The website and organisation suites use
1280×800 desktop / 390×844 phone; the sign-in suite uses 1280×900 / 390×844.
The base product source is unchanged; extra fixture cases only capture its existing screens.

## Verified behavior

- Browser URLs use the organisation subdomain and team path; the API keeps one origin.
- Homepage links, unavailable addresses, root entry, deep links, portals, retries and tab recovery.
- Shared sign-in, selected-cookie handoffs, reauthorization, cancellation and stale/proof recovery.
- Team settings, shared profile return, copied/notification paths and asset MIME/security contracts.

## Checks

- Focused Turbo gates: 19 API tests, 77 admin tests and 26 web tests passed.
- Headless Chromium: 30 organisation cases and 22 handoff cases passed across desktop and phone.
- Homepage and Site Agents link checks passed on both viewports, before and after.
- Homepage hit targets passed at all five viewport sizes; 28 native-scope checks passed.
- Affected lint and typechecks passed on Maxis. No local native build or live UOA sign-in was run.
- Local API tests use scoped fakes, not a full database migration exercise.

## Screens and states

The manifest enumerates every captured state. Embed these pairs directly in the PR description.

| Journey / state | Device | Before | After |
| --- | --- | --- | --- |
| website / signed-out | desktop | Before | After |
| website / signed-in | desktop | Before | After |
| website / address-unavailable | desktop | Before | After |
| website / control | desktop | Before | After |
| website / site-agents | desktop | Before | After |
| organisation / signed-out | desktop | Before | After |
| organisation / one-team | desktop | Before | After |
| organisation / stale-bearer-public-host | desktop | Before | After |
| organisation / one-team-deep-link | desktop | Before | After |
| organisation / several-teams | desktop | Before | After |
| organisation / several-teams-opening-one | desktop | Before | After |
| organisation / one-team-arriving-from-elsewhere | desktop | Before | After |
| organisation / team-profile | desktop | Before | After |
| organisation / same-org-tabs | desktop | New same-origin team-tab recovery; the base used separate team origins. | After |
| organisation / public-host-wait-recovery | desktop | Before | After |
| organisation / public-host-outage | desktop | Before | After |
| organisation / one-team-lookup-recovery | desktop | Before | After |
| organisation / portal-switch-failure-retry | desktop | Before | After |
| organisation / portal-address-failure-retry | desktop | Before | After |
| organisation / portal-no-address | desktop | Before | After |
| organisation / switch-failure | desktop | Before | After |
| organisation / address-failure | desktop | Before | After |
| sign-in / switch | desktop | Before | After |
| sign-in / return | desktop | Before | After |
| sign-in / invalid | desktop | Before | After |
| sign-in / throttled-entry | desktop | Before | After |
| sign-in / waiting | desktop | Before | After |
| sign-in / throttled | desktop | Before | After |
| sign-in / reauthorize-entry | desktop | Before | After |
| sign-in / reauthorize-provider | desktop | Before | After |
| sign-in / reauthorize-callback | desktop | Before | After |
| sign-in / reauthorize | desktop | Before | After |
| sign-in / cancel-entry | desktop | Before | After |
| sign-in / cancel-provider | desktop | Before | After |
| sign-in / cancel | desktop | Before | After |
| sign-in / stale-provider | desktop | Before | After |
| sign-in / stale-callback | desktop | Before | After |
| sign-in / stale | desktop | Before | After |
| sign-in / shared-unavailable | desktop | New recovery state: the shared browser origin waits for a verified team address. | After |
| sign-in / shared-entry | desktop | Before | After |
| sign-in / return-validation-waiting | desktop | Before | After |
| sign-in / return-validation | desktop | Before | After |
| sign-in / renewal-proof-entry | desktop | Before | After |
| sign-in / renewal-proof-login | desktop | Before | After |
| sign-in / renewal-proof-provider | desktop | Before | After |
| sign-in / renewal-proof-callback | desktop | Before | After |
| sign-in / renewal-proof-board | desktop | Before | After |
| sign-in / renewal-team-entry | desktop | Before | After |
| sign-in / renewal-team-login | desktop | Before | After |
| sign-in / renewal-team-provider | desktop | Before | After |
| sign-in / renewal-team-callback | desktop | Before | After |
| sign-in / renewal-team-board | desktop | Before | After |
| website / signed-out | phone | Before | After |
| website / signed-in | phone | Before | After |
| website / address-unavailable | phone | Before | After |
| website / control | phone | Before | After |
| website / site-agents | phone | Before | After |
| organisation / signed-out | phone | Before | After |
| organisation / one-team | phone | Before | After |
| organisation / stale-bearer-public-host | phone | Before | After |
| organisation / one-team-deep-link | phone | Before | After |
| organisation / several-teams | phone | Before | After |
| organisation / several-teams-opening-one | phone | Before | After |
| organisation / one-team-arriving-from-elsewhere | phone | Before | After |
| organisation / team-profile | phone | Before | After |
| organisation / same-org-tabs | phone | New same-origin team-tab recovery; the base used separate team origins. | After |
| organisation / public-host-wait-recovery | phone | Before | After |
| organisation / public-host-outage | phone | Before | After |
| organisation / one-team-lookup-recovery | phone | Before | After |
| organisation / portal-switch-failure-retry | phone | Before | After |
| organisation / portal-address-failure-retry | phone | Before | After |
| organisation / portal-no-address | phone | Before | After |
| organisation / switch-failure | phone | Before | After |
| organisation / address-failure | phone | Before | After |
| sign-in / switch | phone | Before | After |
| sign-in / return | phone | Before | After |
| sign-in / invalid | phone | Before | After |
| sign-in / throttled-entry | phone | Before | After |
| sign-in / waiting | phone | Before | After |
| sign-in / throttled | phone | Before | After |
| sign-in / reauthorize-entry | phone | Before | After |
| sign-in / reauthorize-provider | phone | Before | After |
| sign-in / reauthorize-callback | phone | Before | After |
| sign-in / reauthorize | phone | Before | After |
| sign-in / cancel-entry | phone | Before | After |
| sign-in / cancel-provider | phone | Before | After |
| sign-in / cancel | phone | Before | After |
| sign-in / stale-provider | phone | Before | After |
| sign-in / stale-callback | phone | Before | After |
| sign-in / stale | phone | Before | After |
| sign-in / shared-unavailable | phone | New recovery state: the shared browser origin waits for a verified team address. | After |
| sign-in / shared-entry | phone | Before | After |
| sign-in / return-validation-waiting | phone | Before | After |
| sign-in / return-validation | phone | Before | After |
| sign-in / renewal-proof-entry | phone | Before | After |
| sign-in / renewal-proof-login | phone | Before | After |
| sign-in / renewal-proof-provider | phone | Before | After |
| sign-in / renewal-proof-callback | phone | Before | After |
| sign-in / renewal-proof-board | phone | Before | After |
| sign-in / renewal-team-entry | phone | Before | After |
| sign-in / renewal-team-login | phone | Before | After |
| sign-in / renewal-team-provider | phone | Before | After |
| sign-in / renewal-team-callback | phone | Before | After |
| sign-in / renewal-team-board | phone | Before | After |
