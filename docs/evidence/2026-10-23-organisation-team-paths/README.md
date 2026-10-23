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
| website / signed-out | desktop | [Before](before/website/signed-out-desktop.png) | [After](after/website/signed-out-desktop.png) |
| website / signed-in | desktop | [Before](before/website/signed-in-desktop.png) | [After](after/website/signed-in-desktop.png) |
| website / address-unavailable | desktop | [Before](before/website/address-unavailable-desktop.png) | [After](after/website/address-unavailable-desktop.png) |
| website / control | desktop | [Before](before/website/control-desktop.png) | [After](after/website/control-desktop.png) |
| website / site-agents | desktop | [Before](before/website/site-agents-desktop.png) | [After](after/website/site-agents-desktop.png) |
| organisation / signed-out | desktop | [Before](before/organisation/signed-out-desktop.png) | [After](after/organisation/signed-out-desktop.png) |
| organisation / one-team | desktop | [Before](before/organisation/one-team-desktop.png) | [After](after/organisation/one-team-desktop.png) |
| organisation / stale-bearer-public-host | desktop | [Before](before/organisation/stale-bearer-public-host-desktop.png) | [After](after/organisation/stale-bearer-public-host-desktop.png) |
| organisation / one-team-deep-link | desktop | [Before](before/organisation/one-team-deep-link-desktop.png) | [After](after/organisation/one-team-deep-link-desktop.png) |
| organisation / several-teams | desktop | [Before](before/organisation/several-teams-desktop.png) | [After](after/organisation/several-teams-desktop.png) |
| organisation / several-teams-opening-one | desktop | [Before](before/organisation/several-teams-opening-one-desktop.png) | [After](after/organisation/several-teams-opening-one-desktop.png) |
| organisation / one-team-arriving-from-elsewhere | desktop | [Before](before/organisation/one-team-arriving-from-elsewhere-desktop.png) | [After](after/organisation/one-team-arriving-from-elsewhere-desktop.png) |
| organisation / team-profile | desktop | [Before](before/organisation/team-profile-desktop.png) | [After](after/organisation/team-profile-desktop.png) |
| organisation / same-org-tabs | desktop | New same-origin team-tab recovery; the base used separate team origins. | [After](after/organisation/same-org-tabs-desktop.png) |
| organisation / public-host-wait-recovery | desktop | [Before](before/organisation/public-host-wait-recovery-desktop.png) | [After](after/organisation/public-host-wait-recovery-desktop.png) |
| organisation / public-host-outage | desktop | [Before](before/organisation/public-host-outage-desktop.png) | [After](after/organisation/public-host-outage-desktop.png) |
| organisation / one-team-lookup-recovery | desktop | [Before](before/organisation/one-team-lookup-recovery-desktop.png) | [After](after/organisation/one-team-lookup-recovery-desktop.png) |
| organisation / portal-switch-failure-retry | desktop | [Before](before/organisation/portal-switch-failure-retry-desktop.png) | [After](after/organisation/portal-switch-failure-retry-desktop.png) |
| organisation / portal-address-failure-retry | desktop | [Before](before/organisation/portal-address-failure-retry-desktop.png) | [After](after/organisation/portal-address-failure-retry-desktop.png) |
| organisation / portal-no-address | desktop | [Before](before/organisation/portal-no-address-desktop.png) | [After](after/organisation/portal-no-address-desktop.png) |
| organisation / switch-failure | desktop | [Before](before/organisation/switch-failure-desktop.png) | [After](after/organisation/switch-failure-desktop.png) |
| organisation / address-failure | desktop | [Before](before/organisation/address-failure-desktop.png) | [After](after/organisation/address-failure-desktop.png) |
| sign-in / switch | desktop | [Before](before/sign-in/switch-desktop.png) | [After](after/sign-in/switch-desktop.png) |
| sign-in / return | desktop | [Before](before/sign-in/return-desktop.png) | [After](after/sign-in/return-desktop.png) |
| sign-in / invalid | desktop | [Before](before/sign-in/invalid-desktop.png) | [After](after/sign-in/invalid-desktop.png) |
| sign-in / throttled-entry | desktop | [Before](before/sign-in/throttled-entry-desktop.png) | [After](after/sign-in/throttled-entry-desktop.png) |
| sign-in / waiting | desktop | [Before](before/sign-in/waiting-desktop.png) | [After](after/sign-in/waiting-desktop.png) |
| sign-in / throttled | desktop | [Before](before/sign-in/throttled-desktop.png) | [After](after/sign-in/throttled-desktop.png) |
| sign-in / reauthorize-entry | desktop | [Before](before/sign-in/reauthorize-entry-desktop.png) | [After](after/sign-in/reauthorize-entry-desktop.png) |
| sign-in / reauthorize-provider | desktop | [Before](before/sign-in/reauthorize-provider-desktop.png) | [After](after/sign-in/reauthorize-provider-desktop.png) |
| sign-in / reauthorize-callback | desktop | [Before](before/sign-in/reauthorize-callback-desktop.png) | [After](after/sign-in/reauthorize-callback-desktop.png) |
| sign-in / reauthorize | desktop | [Before](before/sign-in/reauthorize-desktop.png) | [After](after/sign-in/reauthorize-desktop.png) |
| sign-in / cancel-entry | desktop | [Before](before/sign-in/cancel-entry-desktop.png) | [After](after/sign-in/cancel-entry-desktop.png) |
| sign-in / cancel-provider | desktop | [Before](before/sign-in/cancel-provider-desktop.png) | [After](after/sign-in/cancel-provider-desktop.png) |
| sign-in / cancel | desktop | [Before](before/sign-in/cancel-desktop.png) | [After](after/sign-in/cancel-desktop.png) |
| sign-in / stale-provider | desktop | [Before](before/sign-in/stale-provider-desktop.png) | [After](after/sign-in/stale-provider-desktop.png) |
| sign-in / stale-callback | desktop | [Before](before/sign-in/stale-callback-desktop.png) | [After](after/sign-in/stale-callback-desktop.png) |
| sign-in / stale | desktop | [Before](before/sign-in/stale-desktop.png) | [After](after/sign-in/stale-desktop.png) |
| sign-in / shared-unavailable | desktop | New recovery state: the shared browser origin waits for a verified team address. | [After](after/sign-in/shared-unavailable-desktop.png) |
| sign-in / shared-entry | desktop | [Before](before/sign-in/shared-entry-desktop.png) | [After](after/sign-in/shared-entry-desktop.png) |
| sign-in / return-validation-waiting | desktop | [Before](before/sign-in/return-validation-waiting-desktop.png) | [After](after/sign-in/return-validation-waiting-desktop.png) |
| sign-in / return-validation | desktop | [Before](before/sign-in/return-validation-desktop.png) | [After](after/sign-in/return-validation-desktop.png) |
| sign-in / renewal-proof-entry | desktop | [Before](before/sign-in/renewal-proof-entry-desktop.png) | [After](after/sign-in/renewal-proof-entry-desktop.png) |
| sign-in / renewal-proof-login | desktop | [Before](before/sign-in/renewal-proof-login-desktop.png) | [After](after/sign-in/renewal-proof-login-desktop.png) |
| sign-in / renewal-proof-provider | desktop | [Before](before/sign-in/renewal-proof-provider-desktop.png) | [After](after/sign-in/renewal-proof-provider-desktop.png) |
| sign-in / renewal-proof-callback | desktop | [Before](before/sign-in/renewal-proof-callback-desktop.png) | [After](after/sign-in/renewal-proof-callback-desktop.png) |
| sign-in / renewal-proof-board | desktop | [Before](before/sign-in/renewal-proof-board-desktop.png) | [After](after/sign-in/renewal-proof-board-desktop.png) |
| sign-in / renewal-team-entry | desktop | [Before](before/sign-in/renewal-team-entry-desktop.png) | [After](after/sign-in/renewal-team-entry-desktop.png) |
| sign-in / renewal-team-login | desktop | [Before](before/sign-in/renewal-team-login-desktop.png) | [After](after/sign-in/renewal-team-login-desktop.png) |
| sign-in / renewal-team-provider | desktop | [Before](before/sign-in/renewal-team-provider-desktop.png) | [After](after/sign-in/renewal-team-provider-desktop.png) |
| sign-in / renewal-team-callback | desktop | [Before](before/sign-in/renewal-team-callback-desktop.png) | [After](after/sign-in/renewal-team-callback-desktop.png) |
| sign-in / renewal-team-board | desktop | [Before](before/sign-in/renewal-team-board-desktop.png) | [After](after/sign-in/renewal-team-board-desktop.png) |
| website / signed-out | phone | [Before](before/website/signed-out-phone.png) | [After](after/website/signed-out-phone.png) |
| website / signed-in | phone | [Before](before/website/signed-in-phone.png) | [After](after/website/signed-in-phone.png) |
| website / address-unavailable | phone | [Before](before/website/address-unavailable-phone.png) | [After](after/website/address-unavailable-phone.png) |
| website / control | phone | [Before](before/website/control-phone.png) | [After](after/website/control-phone.png) |
| website / site-agents | phone | [Before](before/website/site-agents-phone.png) | [After](after/website/site-agents-phone.png) |
| organisation / signed-out | phone | [Before](before/organisation/signed-out-phone.png) | [After](after/organisation/signed-out-phone.png) |
| organisation / one-team | phone | [Before](before/organisation/one-team-phone.png) | [After](after/organisation/one-team-phone.png) |
| organisation / stale-bearer-public-host | phone | [Before](before/organisation/stale-bearer-public-host-phone.png) | [After](after/organisation/stale-bearer-public-host-phone.png) |
| organisation / one-team-deep-link | phone | [Before](before/organisation/one-team-deep-link-phone.png) | [After](after/organisation/one-team-deep-link-phone.png) |
| organisation / several-teams | phone | [Before](before/organisation/several-teams-phone.png) | [After](after/organisation/several-teams-phone.png) |
| organisation / several-teams-opening-one | phone | [Before](before/organisation/several-teams-opening-one-phone.png) | [After](after/organisation/several-teams-opening-one-phone.png) |
| organisation / one-team-arriving-from-elsewhere | phone | [Before](before/organisation/one-team-arriving-from-elsewhere-phone.png) | [After](after/organisation/one-team-arriving-from-elsewhere-phone.png) |
| organisation / team-profile | phone | [Before](before/organisation/team-profile-phone.png) | [After](after/organisation/team-profile-phone.png) |
| organisation / same-org-tabs | phone | New same-origin team-tab recovery; the base used separate team origins. | [After](after/organisation/same-org-tabs-phone.png) |
| organisation / public-host-wait-recovery | phone | [Before](before/organisation/public-host-wait-recovery-phone.png) | [After](after/organisation/public-host-wait-recovery-phone.png) |
| organisation / public-host-outage | phone | [Before](before/organisation/public-host-outage-phone.png) | [After](after/organisation/public-host-outage-phone.png) |
| organisation / one-team-lookup-recovery | phone | [Before](before/organisation/one-team-lookup-recovery-phone.png) | [After](after/organisation/one-team-lookup-recovery-phone.png) |
| organisation / portal-switch-failure-retry | phone | [Before](before/organisation/portal-switch-failure-retry-phone.png) | [After](after/organisation/portal-switch-failure-retry-phone.png) |
| organisation / portal-address-failure-retry | phone | [Before](before/organisation/portal-address-failure-retry-phone.png) | [After](after/organisation/portal-address-failure-retry-phone.png) |
| organisation / portal-no-address | phone | [Before](before/organisation/portal-no-address-phone.png) | [After](after/organisation/portal-no-address-phone.png) |
| organisation / switch-failure | phone | [Before](before/organisation/switch-failure-phone.png) | [After](after/organisation/switch-failure-phone.png) |
| organisation / address-failure | phone | [Before](before/organisation/address-failure-phone.png) | [After](after/organisation/address-failure-phone.png) |
| sign-in / switch | phone | [Before](before/sign-in/switch-phone.png) | [After](after/sign-in/switch-phone.png) |
| sign-in / return | phone | [Before](before/sign-in/return-phone.png) | [After](after/sign-in/return-phone.png) |
| sign-in / invalid | phone | [Before](before/sign-in/invalid-phone.png) | [After](after/sign-in/invalid-phone.png) |
| sign-in / throttled-entry | phone | [Before](before/sign-in/throttled-entry-phone.png) | [After](after/sign-in/throttled-entry-phone.png) |
| sign-in / waiting | phone | [Before](before/sign-in/waiting-phone.png) | [After](after/sign-in/waiting-phone.png) |
| sign-in / throttled | phone | [Before](before/sign-in/throttled-phone.png) | [After](after/sign-in/throttled-phone.png) |
| sign-in / reauthorize-entry | phone | [Before](before/sign-in/reauthorize-entry-phone.png) | [After](after/sign-in/reauthorize-entry-phone.png) |
| sign-in / reauthorize-provider | phone | [Before](before/sign-in/reauthorize-provider-phone.png) | [After](after/sign-in/reauthorize-provider-phone.png) |
| sign-in / reauthorize-callback | phone | [Before](before/sign-in/reauthorize-callback-phone.png) | [After](after/sign-in/reauthorize-callback-phone.png) |
| sign-in / reauthorize | phone | [Before](before/sign-in/reauthorize-phone.png) | [After](after/sign-in/reauthorize-phone.png) |
| sign-in / cancel-entry | phone | [Before](before/sign-in/cancel-entry-phone.png) | [After](after/sign-in/cancel-entry-phone.png) |
| sign-in / cancel-provider | phone | [Before](before/sign-in/cancel-provider-phone.png) | [After](after/sign-in/cancel-provider-phone.png) |
| sign-in / cancel | phone | [Before](before/sign-in/cancel-phone.png) | [After](after/sign-in/cancel-phone.png) |
| sign-in / stale-provider | phone | [Before](before/sign-in/stale-provider-phone.png) | [After](after/sign-in/stale-provider-phone.png) |
| sign-in / stale-callback | phone | [Before](before/sign-in/stale-callback-phone.png) | [After](after/sign-in/stale-callback-phone.png) |
| sign-in / stale | phone | [Before](before/sign-in/stale-phone.png) | [After](after/sign-in/stale-phone.png) |
| sign-in / shared-unavailable | phone | New recovery state: the shared browser origin waits for a verified team address. | [After](after/sign-in/shared-unavailable-phone.png) |
| sign-in / shared-entry | phone | [Before](before/sign-in/shared-entry-phone.png) | [After](after/sign-in/shared-entry-phone.png) |
| sign-in / return-validation-waiting | phone | [Before](before/sign-in/return-validation-waiting-phone.png) | [After](after/sign-in/return-validation-waiting-phone.png) |
| sign-in / return-validation | phone | [Before](before/sign-in/return-validation-phone.png) | [After](after/sign-in/return-validation-phone.png) |
| sign-in / renewal-proof-entry | phone | [Before](before/sign-in/renewal-proof-entry-phone.png) | [After](after/sign-in/renewal-proof-entry-phone.png) |
| sign-in / renewal-proof-login | phone | [Before](before/sign-in/renewal-proof-login-phone.png) | [After](after/sign-in/renewal-proof-login-phone.png) |
| sign-in / renewal-proof-provider | phone | [Before](before/sign-in/renewal-proof-provider-phone.png) | [After](after/sign-in/renewal-proof-provider-phone.png) |
| sign-in / renewal-proof-callback | phone | [Before](before/sign-in/renewal-proof-callback-phone.png) | [After](after/sign-in/renewal-proof-callback-phone.png) |
| sign-in / renewal-proof-board | phone | [Before](before/sign-in/renewal-proof-board-phone.png) | [After](after/sign-in/renewal-proof-board-phone.png) |
| sign-in / renewal-team-entry | phone | [Before](before/sign-in/renewal-team-entry-phone.png) | [After](after/sign-in/renewal-team-entry-phone.png) |
| sign-in / renewal-team-login | phone | [Before](before/sign-in/renewal-team-login-phone.png) | [After](after/sign-in/renewal-team-login-phone.png) |
| sign-in / renewal-team-provider | phone | [Before](before/sign-in/renewal-team-provider-phone.png) | [After](after/sign-in/renewal-team-provider-phone.png) |
| sign-in / renewal-team-callback | phone | [Before](before/sign-in/renewal-team-callback-phone.png) | [After](after/sign-in/renewal-team-callback-phone.png) |
| sign-in / renewal-team-board | phone | [Before](before/sign-in/renewal-team-board-phone.png) | [After](after/sign-in/renewal-team-board-phone.png) |
