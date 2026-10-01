# AUTH220: original learning callback continuation proposal

Status: strict boundary approved by the team-isolation owner and database
specialist; implementation passes final original-source verification; final integration remains gated. Reserved migration:
`20260930170040_original_learning_callback_continuation`, after the scoped
learning correction `20260930170030_learning_team_isolation` and frozen
compiler prerequisites. Credential scope qualification `20260930170035` must
precede this migration. No generic resume or tuple-admission API is provided.

The owner confirmed the existing issuer DTO on 30 September: only
`TeamAuthorityRecordSchema`, resolved from the durable original source. The
actual configured issuer is `createTeamJobAdmitter`; it additionally requires
its current fenced admission confirmation. `createTeamSessionAdmitter` handles
the separate interactive source. A callback cannot choose either source tuple.

## Original capture

Before the outbound Remember request, refresh the currently installed branded
`TeamAdmission`. Capture its exact local/external organisation and team,
principal kind/ID, subject version, authority kind/ref/fence, original source
and grant epoch through the trusted serving facade. Bind the human owner to the
original verified identity/source, not `effectiveUserId` from actor JSON.

For interactive work, the source is the original human SID, selection generation
and subject epoch. For configured learning, it is the canonical originating
review/evidence source plus the current original queue claim/ref/fence. These
branches stay distinct; a job is never converted into a fabricated session.

The grant additionally binds agent, destination, endpoint/operation, canonical
outbound body hash and allowed candidate/admission metadata. Its expiry is the
minimum of thirty seconds and the original authority/claim lifetime. Source
epoch, checked count and expiry are fixed by the service; model input cannot
choose them. The captured ownership/source is immutable. Creating a grant does
not widen source or destination disclosure.

Actor JSON can retain attribution for evidence review, but it is never read as
an admission proof. No bearer token is stored or returned. A grant handle alone
does not authorize a callback, including on another API replica.

## One fixed continuation purpose

The existing fixed Remember JWT verifier checks the issuer, exact audience,
registered key, RS256/type, thirty-second lifetime, subject and exact canonical
callback-body hash. It returns a privately branded verified proof, never a
caller-constructible object. The trusted fixed-purpose adapter accepts that
proof; it cannot accept an arbitrary org/team/principal, opaque handle alone,
role flag, SQL signer, key URL or expiry override.

Logical adapter input (not a public JSON API):

```ts
type OriginalLearningContinuationInput = {
  callbackProof: VerifiedRememberSourceProof;
  request: SourceAuthorizationRequest;
};
```

The private AUTH220 broker compares the verified proof's body hash and subject
with the immutable source grant, exact binding and destination. It atomically
fences the callback JTI through content-free, typed replay accounting. It locks
the grant/source, then rechecks database-clock expiry, remaining checks,
original grant/source epoch and current original authority. For interactive
work the same SID/person/team/selection generation must remain live. For
configured work the same canonical source and current original claim/ref/fence
must remain live. Unknown, changed, retired or revoked origins are refused.

The fixed broker returns only the original-source DTO required by the existing
trusted admission issuer. It cannot return a content row or arbitrary directory
record. The broker returns the existing `TeamAuthorityRecord`, while immutable
private metadata retains the logical continuation binding:

```ts
type OriginalLearningContinuation = Readonly<{
  kind: "interactive_source" | "configured_source";
  originalSource: TeamAuthorityRecord; // Fixed broker result validated by the existing schema.
  grantId: string;
  grantEpoch: string; // Private UUID generation, not a model-selected counter.
  callbackJti: string;
  callbackHash: string;
  expiresAt: number;
}>;
```

`VerifiedRememberSourceProof` is an exported opaque type whose actual facts
live only in the signature verifier's private weak map. `TeamAuthorityRecord` is the confirmed existing broker
DTO; only the fixed original-source continuation may produce it. Do not implement structural casts or parse a
`TeamAuthorityRecord` supplied in a callback body as a replacement.

The existing original-source issuer re-admits this result with fresh live UOA
verification. Only then does `withTeamAuthority` install its branded frame and
`getPrismaClient()` read the exact grant/evidence/destination. Refresh the same
original authority before and after each external await and before signing or
delivering the decision. Refuse a changed source/grant epoch or claim after a
lock/wait. Remote model, UOA and network calls stay outside content transactions.

## Consumption, replay and SQL permissions

JWT replay accounting is global anti-alias service metadata, not global product
access. Its closed broker supports only record/check/expiry of the exact verified
callback purpose. Serving roles receive no general table CRUD or arbitrary replay
lookup. Counts and denied identifiers do not enter a member-facing response.
The callback source table is classified as private control metadata (`I`);
runtime roles cannot read it. Exact native configured sources and their required
ancestors are locked through the frozen source-kind map, never a table supplied
by the caller. Only immutable row keys receive private locking privileges.
Configured activity, original source generation, Boot, lease, live admission,
credential and source-grant expiry are checked again after waits using the
database's current clock, including deferred commit checks.

One callback JTI is consumed at most once. A retry uses a newly verified callback
proof but the same original immutable source/grant; the bounded grant check budget
does not reset. Expiry, source withdrawal or replaced claims cannot be repaired
by minting a new principal/team. An authority outage returns unavailable and
grants no evidence. Pruning expired replay metadata does not revive an expired
proof. Issuer/control signing material is unavailable through SQL.

This checkpoint deliberately retains callback metadata with migration-only
deletion. Generic runtime deletion remains denied. A fixed expiry pruner with
genuine original-sweep admission and bounded child-before-parent cleanup is a
release requirement before remote learning activation or agent deletion; the
present migration does not claim to provide that lifecycle.

The fixed source-backed expiry lane is implemented as an unfrozen draft in
reserved migration `20260930170062`. It retains the original mechanical receipt
through child-before-parent deletion and a deferred COMMIT check. Its
[reviewed plan](2026-10-01-learning-callback-expiry.md) records native proof and
final code review still pending, and the explicitly deferred historical replay
rows that have no source grant. This does not lift the activation gate.

The continuation is a machine-only foundation. Its Remember consumer, fixed
service verifier, outbound client and admitted API proof fixtures remain on
the separate memory feature branch (PR 1052). That consumer uses the existing
personal/team Memories surface; no callback administration screen is needed.

## Required proof

Two API replicas must admit a legitimate callback using the same durable original
grant without sharing an in-memory frame. Deny copied handles, forged tuple/actor
JSON, altered body/destination/subject, replayed JTI, concurrent exhaustion,
expired original proof, team switch, sign-out/revocation, source withdrawal and
configured claim replacement. Commit revocation on a second connection during
the original callback and refuse its subsequent statement/delivery. Prove no
general runtime role can invoke AUTH220 with invented verified-proof fields,
read replay metadata, install a replacement scope or obtain signer/key material.

## Verified foundation checkpoint

The immutable migration has 458 lines and SHA256
`c3c52691e8230da803f0fd8ad60c594ec5e24f860b1c28574b959f4a7e87eafd`.
Fresh complete lexical replay and all five restricted-role catalogue checks
pass after the narrow original credential qualification prerequisite. The
full database isolation suite passes 158 assertions and learning storage
passes seven, with no skips. Database, runtime and memory dependency builds,
focused API TypeScript, focused lint, compiler idempotency and committed
migration immutability checks pass.

The feature-side actual API fixture passes 24 assertions without skips,
including original Session, Agent and Voice credential positives, configured
claim replacement, two replicas, native revocation, Boot/Agent/Voice expiry
behind real row locks, delayed headers/body, and concurrent evidence/queue
rollback. Eleven focused memory boundary assertions pass. These fixtures use
the real local issuers and restricted PostgreSQL with deterministic UOA
responses; offline credential seeds do not prove account pairing. They are
proof of the independent foundation with its feature consumer, not a claim
that that consumer is installed on the isolation integration branch.

Durable evidence is preserved outside the disposable worktree at
`/Volumes/External/Projects/nessie-evidence/remember-original-callback-20261001`.
Full API compilation, strict CI fixture provisioning, fixed expiry pruning,
remote SQL isolation and real provider/production activation remain release
requirements.
