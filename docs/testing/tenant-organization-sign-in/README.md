# Tenant organization sign-in

The tenant address resolves to one stable UOA organization. Nessie carries it through the PKCE authorize request, signed configuration URL, callback exchange and stored renewal context. UOA PR [#130](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/130) must be deployed first.

## Checks

- Maxis: `test:tenant-organization` through Turbo for API, admin and client-core: 93 assertions passed, including anonymous tenant resolution, first-click/stored-return lookup, scoped JWT, authorize/exchange URL equality, refresh URL validation and callback forwarding. These are unit/HTTP-boundary fixtures; no database is used.
- Maxis: the full admin unit suite passed 2,842 tests. Translation lint passed all seven supported languages.
- Headless Edge on Maxis: all 14 existing tenant-handoff scenarios passed at 1280 px and 390 px. The focused recovery and stale-session cases were repeated after fixture cleanup changes (four passes). They assert the organization on authorize and code exchange, then arrival at the original tenant URL.
- Actual base revision `e40e227eb8` and final implementation were rendered at matching desktop/phone viewports. The base comparison runs the recovery journey at both widths.
- Screenshots use synthetic accounts and an HTTP-boundary provider fixture. Actual UOA chooser before/after screenshots, generated from its real chooser service, are embedded in the paired PR. Local tests do not log in with a real Google account or accept real invitations.

## Journey

1. Tenant sign-in entry.
2. Identity provider fixture (the paired UOA PR shows the real sign-in and organization chooser).
3. Nessie callback while the exchange completes.
4. Channels on the original tenant address.

Nessie adds no visible controls or strings. The changed behavior is the organization scope carried into UOA and preserved on return. The shared public tenant resolver remains anonymous; membership remains UOA-owned.
