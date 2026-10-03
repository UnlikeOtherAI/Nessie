# One-off debug login

The bottom-right debug button and Advanced → Session debug issue a JSON object
with exactly `url` (this app origin) and `token` (an opaque login code). The
login debug button accepts either this JSON or its bare code.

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
