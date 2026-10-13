# Personal inference authentication and host delegation

The [approved plan](../plans/2026-10-13-executor-chatgpt.md) owns this machine-only
protocol. Its eventual human doorway is the selected connection's AI accounts
section in the existing local Computer console. Server challenges and public key
delegation do not enable local OAuth or quota use by themselves.

## Implemented contract checkpoint

`personal-challenge` and `personal-delegation` are signed daemon operations.
The server builds a one-use, short-lived challenge bound to API origin, current
executor epoch, `chatgpt` role, local opaque profile id, companion key fingerprint,
and current owner/selected-team principal. Consumption rechecks that principal,
requires the machine's attestation and the companion's Ed25519 possession proof,
and atomically consumes the challenge. Unknown, expired, reused or mismatched
proofs fail. Hosted mode categorically refuses these operations.

The existing local-weights host remains separate. Delegated hosts have explicit
`chatgpt` role, exact profile/team association and their own public key. They do
not masquerade as Desktop, use the service machine key, or replace the existing
executor's local host. Delegation tables contain public authority references only;
OpenAI account/client mappings and tokens never enter the database.

UOA authority uses only stable subject/reference data plus fresh subject-asserted
UOA API membership and epoch checks. An org/admin role does not substitute for the
exact team's membership. An unbound local install uses its own membership records;
a UOA-bound install has no local membership or profile-mirror fallback. Known
existing identity debt is tracked [separately](../plans/2026-10-13-uoa-identity-authority-debt.md).

Signed ChatGPT attempts require the typed private authority to survive parsing and
match their run id. Provider context/output capacities and `xhigh`/`max` effort
are admitted for the explicit cloud source, while the existing local attempt
limits remain 1,000,000/100,000 tokens and low/medium/high effort. The backend's
documented natural output bound remains the required hard-cap admission rule.

## Provider OAuth boundary

The local OAuth provider uses the official
[registration/sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
and [session lifecycle](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
contract. It registers Nessie with `dynamic_agent_client`, exchanges only with the
issued client id, preserves registration and host identity for returning sign-in,
and uses the exact 127.0.0.1 loopback path with PKCE/state/nonce. Identity verifies
the OpenAI JWKS signature, issuer, audience, expiry, nonce and selected subject.
A verified identity without plan-use scopes remains identity-only.

HTTP responses are bounded, redirects are refused, endpoints stay on OpenAI's
issuer, JWT verification uses the maintained `jose` library, and failures expose
stable codes rather than provider text or credential bodies. Refresh sends the
saved client/refresh grant with no scope override. A successful refresh must
return nonempty access and replacement refresh tokens; malformed HTTP 200 replies
never restore or retry the spent predecessor. Remote revocation is bounded
and reports confirmation separately from local deletion.

The challenge origin comes from the shared public-origin resolver: configured
`api.publicUrl` on self-hosted deployments, with trust-scoped request fallback
only in local mode. Consumption rechecks that origin. A person carrying a UOA
subject, or a UOA-bound team, cannot use locally mirrored membership merely
because the provider or organization mapping is unavailable.

## Required activation work still pending

This checkpoint supplies contracts and OAuth primitives, not a credential store
or an enabled production account. The actual profile lifecycle, cross-process
refresh/disconnect CAS, independent installed/live runtime verification, native
interactive-user custody, persistent service-wide host admission barrier, and
delegated transport/receipt-only authentication must land before any token write
is reachable. No fixture verifier may enable production activation.

Windows service callers must be impersonated and match the exact pairing's
`paired-by.sid`; missing ownership or an administrator substitute refuses. The
service attests only a fresh server-built challenge. No provider token or private
key crosses its control pipe. While a personal custodian is protected, arbitrary
SYSTEM host execution is forbidden across all pairings; isolated/non-host service
capabilities remain available. Disappearance of the companion cannot lift this
durable barrier. A verified non-elevated companion owns its key, credentials and
outbox; ordinary restart reattests that key without repeating OAuth.

Expiry, parent revoke/re-pair, or UOA authority loss blocks new inference. Original
receipts need a separate restricted reconciliation authority after such fencing;
they must never imply permission to replay a provider POST. Native mutation and
outbox cleanup evidence are part of that required transport checkpoint.

## Focused verification

Export a dedicated `DATABASE_URL` and run `turbo run test:chatgpt-auth
--filter=@nessie/executor --filter=@nessie/api --concurrency=2`, alongside `test:personal-inference` for
schemas. OAuth fixtures generate signed test ID tokens and make no real provider
request. Database migration/delegation races, real native custody, active-fetch
fencing and end-to-end account lifecycle evidence remain pending. No live OAuth
or personal quota smoke has been performed by these fixtures.
