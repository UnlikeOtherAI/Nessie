# Remember source callback authority

This callback is held behind the
[team-isolation integration gate](../plans/2026-09-30-remember-team-isolation.md).
The signed HTTP envelope below is not a replacement for the parallel task's
original admitted database scope and fixed callback authority.

`POST /api/internal/remember/source-authorize` is a machine-only boundary. Its
`public` route flag bypasses global human-session middleware; it does not grant
access. The route requires `X-Remember-Source-Request`, an RS256 JWT issued by the
fixed `REMEMBER_UOA_AUDIENCE` origin (default `https://api.remember.ninja`) for the
single exact `REMEMBER_NESSIE_ISSUER` audience (default
`https://api.nessie.works`). The verifier obtains keys only from that issuer's
`/.well-known/jwks.json`, never from a token or request-supplied URL.

The proof must have a key ID, subject matching the captured binding, exact
canonical request hash, issue and expiry times within thirty seconds, and a
unique JTI. `LearningAuthorityRequest` durably fences concurrent replays across
instances. Expired rows may be removed after expiry; expired proofs remain
invalid independently of row retention. Database/key-service outages fail
closed with 503; rejected proofs and revoked authority return 403. Responses
never expose denied titles, content or counts.

Only after proof verification does the broker reload its captured source grant,
verify the original actor/binding/destination, query live UOA authority, and
consume one of its maximum 100 callback checks. Each callback freshly checks
sources and complete revision graphs. Denied candidates are omitted rather than
blocking unrelated authorized candidates. Other people's private human messages
are not admitted merely because the caller belongs to their channel.

The decision uses the Nessie UOA configuration signing key and contains the exact
`decision` envelope, signed for Remember. Its expiry cannot outlive the incoming
proof or source decision. Signing configuration is an explicit deployment
prerequisite; there is no static bearer or ordinary-session fallback.

External semantic processing is a separate grant. A matching personal-owner or
shared-team `LearningCohort` must explicitly enable `processorId = jina`; the
migration grants nothing by default. Ordinary source read permission, a Jina API
key, or a denied candidate's configuration cannot supply that consent. Every
accepted graph's exact cohort must be configured, and source disclosure remains
an independent restriction. Other-human or unknown private lineage cannot be
sent to the processor. Derived private sources additionally require a single-human
source channel and complete recorded lineage; multi-person private derivations
need a future exact-content external-recipient approval path.

## Supported sources

The built-in source loader supports current message revisions, redacted tool
lifecycle previews, and run events, retaining their existing disclosure checks.
Tool previews do not establish exact arguments or successful task completion.
Knowledge versions and artifact source families currently return no allowed
sources: an exact version/root/hash adapter through
`resolveKnowledgeFileVersionSource`, version disclosure checks and FileService
read authorization is still required. The callback does not invent that mapping
or store a duplicate transcript.

## Verification

Use an exclusively owned migrated database with `DATABASE_URL` exported and run
`pnpm exec turbo run test:learning --filter=@nessie/api --concurrency=1`.
The callback tests exercise real RSA signing/verification, Fastify injection,
Postgres replay races, fresh grant consumption, rejected authority and outages.
