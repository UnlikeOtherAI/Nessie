# One-off debug login

The user-menu debug entry and Advanced → Session debug issue a JSON object
with exactly `url` (this app origin) and `token` (an opaque login code). The
bottom-right login debug button accepts either this JSON or its bare code.

Codes expire after 30 minutes and are consumed once. Renew atomically revokes
the preceding code. UnlikeOtherAI stores the grant, binds it to the issuing
app/environment and source refresh family, and rechecks expiry, source
revocation, identity epoch and team access when redeeming it. Redemption creates
an independent UOA refresh family and an independent Nessie session/account
cookie slot. Source credentials, claims, storage and cookies are never exported.

Issuance requires a current UOA human session and its matching refresh cookie.
Unbound local installations and machine/API credentials cannot issue codes.
Redemption resolves the existing stable UOA subject binding and selected team;
it does not provision users or copy profile data. Old credential dumps are not
accepted. Both routes require permitted browser origins, rate limiting and
no-store responses. Tokens travel only in request bodies.

API: `POST /api/auth/debug-login/issue` with `{previousToken?}`; authenticated,
returns `{token,expiresIn:1800}` in the standard response envelope.
`POST /api/auth/debug-login/redeem` with `{token}` returns the ordinary fresh
`{token,me}` response and a new HttpOnly refresh cookie.

Normal UOA logout uses `POST /auth/revoke` with `scope: "family"`. Nessie holds
the local family lock while confirming this upstream revocation, then deletes
only that family's local credential. Upstream failure preserves the local
family for retry. Unused grants die with the source; redeemed recipient
families survive source logout. The browser confirms UOA logout before clearing
its credential and checks that the active account did not switch meanwhile.

Native builds configure `VITE_ADMIN_PUBLIC_URL` (or `NESSIE_ADMIN_PUBLIC_URL` /
`NESSIE_ADMIN_ORIGIN` at build time) so pasted JSON validates against the public
app URL. Issuance returns that server-configured public origin.

Verification: `DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`
runs the server glue and logout regressions with built dependencies.
`DEBUG_LOGIN_ADMIN_URL=… DEBUG_LOGIN_SCREENSHOTS=<durable directory> node
admin/e2e/debug-login/run.mjs` exercises real controls against deterministic
backend fixtures. This frontend evidence does not claim live UOA acceptance.
Each recipient redeems its code on a device that was signed out earlier, so the
run also proves that a redeemed code clears the sign-out marker
([authentication](../deployment-modes-and-auth-spec/authentication.md), "signed
out stays signed out") and that a reload restores the session. Set
`CHROMIUM_PATH` to the local browser; its default is the macOS Chrome.

The authenticated shell has no floating debug issuer. Its account menu opens
the shared controlled dialog, including on phones. Signed-out login keeps its
import button because there is no account menu there. The browser evaluation
checks both doorways on desktop and mobile.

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

Site-agent redemption returns a rotating opaque `frameRefreshToken` instead of
setting a browser refresh cookie. It renews through the shared refresh
coordinator’s frame transport and expires locally within 30 minutes of the last
renewal; exact-family disposal never signs out the source. The ordinary debug
login response and its cookie/account-slot contract remain unchanged.
