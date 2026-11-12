# One-off debug login

App-wide super users can use the account-menu debug entry or
Advanced → Super users → Session debug to issue a JSON object
with exactly `url` (this app origin) and `token` (an opaque login code). The
bottom-right login debug button accepts either this JSON or its bare code.

Codes expire within 30 minutes, capped by the source session and original
authentication-proof deadlines, and are consumed once. Renew atomically revokes
the preceding code. UnlikeOtherAI stores the grant, binds it to the issuing
app/environment and source refresh family, and rechecks expiry, source
revocation, identity epoch and team access when redeeming it. Redemption creates
an independent UOA refresh family and an independent Nessie session/account
cookie slot. Source credentials, claims, storage and cookies are never exported.

Ordinary codes use a purpose-bound, authenticated encrypted envelope containing
the UOA grant and the source family's verified `configUrl`. Both JSON and
bare-code paste carry this opaque envelope unchanged. Redemption validates the
recovered URL against the configured endpoint before contacting UOA, preserving
organisation query parameters without accepting a caller-selected destination.
Renew opens the previous envelope and passes only its UOA grant upstream; a
different source configuration or invalid envelope is refused before transport.
Previously issued raw grants still redeem against the configured default URL.
UOA remains the one-use, expiry and source-revocation authority for every grant.

Issuance requires a current UOA human session and its matching refresh cookie.
Unbound local installations and machine/API credentials cannot issue codes.
Redemption resolves the existing stable UOA subject binding and selected team;
it does not provision users or copy profile data. Old credential dumps are not
accepted. Both routes require permitted browser origins, rate limiting and
no-store responses. Tokens travel only in request bodies.

Admin API: `POST /api/auth/debug-login/admin-issue` with `{previousToken?}`;
authenticated and checked against the live platform super-user flag,
returns `{url,token,expiresIn}` in the standard response envelope, with a positive
integer lifetime no greater than 1800 seconds.
The personal `/api/auth/debug-login/issue` endpoint retains the same UOA
identity checks for ordinary site-agent sign-in handoff; it is not the admin
debug issuer. Organisation roles never admit the admin endpoint.
`POST /api/auth/debug-login/redeem` with `{token}` returns the ordinary fresh
`{token,me}` response and a new HttpOnly refresh cookie.

Normal UOA logout uses `POST /auth/revoke` with `scope: "family"`. Nessie holds
the local family lock while confirming this upstream revocation, then deletes
only that family's local credential. Upstream failure preserves the local
family for retry. Unused grants die with the source; redeemed recipient
families survive source logout. The browser confirms UOA logout before clearing
its credential and checks that the active account did not switch meanwhile.

Pasted JSON validates against the server's canonical `signInOrigin` from the
public host resolver. This also works on the installed shell's pinned
`app.nessie.works` origin when the shared sign-in is on `nessie.works`.
Local installations use `VITE_ADMIN_PUBLIC_URL` (or `NESSIE_ADMIN_PUBLIC_URL` /
`NESSIE_ADMIN_ORIGIN` at build time), then their current origin. Issuance returns
the server-configured public origin; the code cannot select its own server.

Redemption carries the stored original-proof resolver through both current-team
admission and canonical profile hydration. A valid upstream exchange alone does
not admit a Nessie session. Canonical profile validation completes before any
recipient cookie is issued. Account and homepage listings omit legacy families
without original proof, because those families cannot hydrate a current UOA
profile. Listing does not revoke them or manufacture proof: a fresh interactive
sign-in establishes the required authority.

Verification: `DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`
runs real original-proof admission/profile checks, mixed legacy/current account
listing, capped grant expiry, server glue and logout regressions with built dependencies.
`DEBUG_LOGIN_ADMIN_URL=… DEBUG_LOGIN_SCREENSHOTS=<durable directory> node
admin/e2e/debug-login/run.mjs` exercises real controls against deterministic
backend fixtures. This frontend evidence does not claim live UOA acceptance.
Set `DEBUG_LOGIN_ADMIN_URL=http://app.nessie.localhost:<port>` and
`DEBUG_LOGIN_CANONICAL_ORIGIN=http://nessie.localhost:<port>` to exercise the
installed-shell/shared-sign-in origin split. The journey checks wrong-server
refusal, canonical JSON admission, pending redemption and the reached shell at
390 and 1280 px. `DEBUG_LOGIN_EXPECT_CANONICAL_REJECTION=1` records the base
revision's rejection and uses its already-supported bare-code path to finish
the unchanged downstream journey.
Each recipient redeems its code on a device that was signed out earlier, so the
run also proves that a redeemed code clears the sign-out marker
([authentication](../deployment-modes-and-auth-spec/authentication.md), "signed
out stays signed out") and that a reload restores the session. Set
`CHROMIUM_PATH` to the local browser; its default is the macOS Chrome.

The authenticated shell has no floating debug issuer. Its account menu opens
the shared controlled dialog, including on phones. Signed-out login keeps its
import button because there is no account menu there. The browser evaluation
checks both doorways on desktop and mobile.
The fixture supplies opaque envelope-shaped codes larger than the former 2 KiB
paste limit, exercises JSON and bare-envelope imports plus legacy raw codes,
and checks clickable Create, Copy, Renew, Sign in and Cancel controls. Envelope
authentication and configuration binding are exercised by the API tests, not
the frontend transport fixture. Set `DEBUG_LOGIN_CAPTURE_SCREENSHOTS=0` for
behavior-only verification without collecting unchanged-screen evidence.

The embedded site-agent sign-in popup reuses this same UOA grant authority.
Normal SSO and explicit selected-team choice happen in a service-origin popup.
After a user presses Continue, the code is sent only to that popup’s exact
service-origin iframe opener with a fresh attempt nonce. The iframe checks
both window identity and origin, consumes the attempt once, and redeems through
`useAuthSession().redeemLoginCode`. Neither the code nor any resulting session
material is sent to the website host or stored in a shared procedure. Browser
storage refusal keeps the current bearer in document memory only; reload loses
that sign-in. This path does not enable code issuance for local or machine
accounts.

The reusable site-agent host may request `{siteAgent:{installationId,hostOrigin}}`
at issuance. That returns a purpose-separated AES-GCM envelope expiring after
60 seconds, wrapping the UOA grant and exact human/org/team/registration. Redeem
requires the same target in the body and verifies the current registration and
UOA exchange before issuing a frame session. The underlying UOA grant remains
the one-use and source-revocation authority; raw debug codes cannot impersonate
this host-context contract. See [the SDK guide](../testing/site-agent-embed-sdk.md).

The encrypted handoff also retains the source refresh family's verified config
URL. Redemption and the resulting refresh family use that exact configuration:
an `organizationId` query parameter is an authority boundary, not presentation.
Redeeming an organisation-scoped grant against the default config makes UOA
refuse it even when the grant is fresh. The server validates the sealed config
against its configured endpoint before making an upstream request; clients
cannot supply a replacement config in the redemption body. Ordinary debug
codes continue to use the configured default endpoint.
Failed redemption logs only a fixed processing stage and whether the request
is embedded, never credentials, config URLs, identities or upstream error text.

Site-agent redemption returns a rotating opaque `frameRefreshToken` instead of
setting a browser refresh cookie. It renews through the shared refresh
coordinator’s frame transport and expires locally within 30 minutes of the last
renewal; exact-family disposal never signs out the source. The ordinary debug
login response and its cookie/account-slot contract remain unchanged.
