# Session token mechanics

The [authentication contract](authentication.md#43b-session-token-contract-jwt)
owns the session fields and authority. `api/src/auth/session.ts` uses `jose`
for asynchronous signing and verification, with an explicit HS256 allowlist
and `typ: JWT`. Secret bytes remain UTF-8, so existing correctly formed HS256
sessions keep working. Imported HMAC keys are reused in a bounded four-secret
cache; verification performs no key discovery or network call.

Every admitted token has exactly three compact segments and typed finite
`exp`/`iat`, nonempty scope/subject/session/provider identifiers, a supported
provider type, string roles, and a valid optional `tv`, `pv` and immutable UOA
proof. Unsupported critical headers and unencoded payloads fail closed.
`jose` also enforces registered time claims on ordinary admission.

Logout deliberately accepts an expired access token to identify its exact
session. It uses `compactVerify` to authenticate the signature and the same
claim schema before reading `sub`/`sid`; access expiry does not waive signature
authentication. Live refresh-session revocation, `User.tokenVersion`, UOA
membership and UOA credential epochs retain their existing authority. The
library supplies token mechanics only.

## Verification and performance

Run `test:jwt-auth` through Turbo on `@nessie/api` with a migrated
`DATABASE_URL`. It includes legacy-signature compatibility, malformed claims
and headers, key reuse, exact-session logout, refresh/revocation and UOA/team
request admission. Gmail Pub/Sub verification is covered by the same gate.

After building that dependency closure, compare the actual request-admission
service against an earlier revision with:

```sh
node --import tsx api/scripts/benchmark-jwt-admission.mjs --baseline-ref <commit>
```

The benchmark asserts the same live session, revocation, membership and UOA
calls in both revisions, then measures sequential and concurrency-16 latency,
throughput and CPU. Its database and UOA collaborators resolve asynchronously
with fixed data. It excludes HTTP, PostgreSQL and upstream network latency;
its results do not establish end-to-end request latency.
