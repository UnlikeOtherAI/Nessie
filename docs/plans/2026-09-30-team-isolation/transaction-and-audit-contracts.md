# Transaction scope proofs and audit-chain transition

Planning contracts, reviewed with the complete isolation package before code
changes. These resolve the transaction replay and audit-chain findings in
Astra's first review of `8d369a386`. They override the less specific protocol
descriptions in the initial plan and database inventory.

## A scope assertion belongs to one PostgreSQL transaction

The trusted signer runs inside the API/worker admission layer. It accepts only
an immutable, already admitted `TeamDataScope`, never a request body or arbitrary
org/team strings. Its signing key is unavailable to database serving roles and
to agent SQL tools. Database transaction facts come from the checked-out
connection; caller-supplied facts are refused.

For each transaction the execution facade performs this fixed sequence:

1. Check out one connection and begin the short transaction. For Prisma, use
   the interactive transaction client for every subsequent operation.
2. On that connection read `current_database()`, the database OID,
   `pg_backend_pid()` and `pg_current_xact_id()::text`. The last value is a full
   epoch-aware XID and is allocated after BEGIN. These PostgreSQL facts are not
   read from custom settings. No database content operation precedes this step.
3. Verify the admitted authority is still within its lifetime and, where
   applicable, its session, capability or fenced job claim remains active.
   Revalidation that requires UOA happens outside the database transaction;
   discard/restart the transaction if fresh admission is needed.
4. Mint a fresh assertion for purpose `nessie.team-data.transaction.v1`, binding
   deployment audience, database name/OID, backend PID, full XID, local org/team,
   external binding where configured, principal kind/ID, authority reference,
   session/capability/claim fence, issued-at, expiry, nonce and signing-key ID.
   Sign a fixed canonical field encoding, without optional unsigned fields.
5. Install it with `set_config('nessie.scope_assertion', assertion, true)` on
   that same connection. Execute all delegates/raw SQL through its pinned
   transaction client. Commit or roll back, then release the connection.

The verifier compares signature, audience, purpose, expiry and the database,
backend and full-XID values with PostgreSQL's own execution context. It returns
only a validated org/team/principal tuple or no tuple. Session/capability
revocation and job lease/fence predicates use bounded owner-only lookup functions;
they cannot be supplied by another custom setting. No valid proof means no
content rows and no content writes. Its key lookup and these predicates have
fixed, qualified object names and no dynamic SQL.

Expiry is evaluated against the statement time. The assertion's lifetime is at
most 30 seconds and never exceeds the admitted proof, capability or job lease
lifetime. Preserve fresh UOA admission on each incoming request, with only the
existing in-flight deduplication and no result cache across requests. A team
switch or local/known UOA revocation invalidates an admitted scope immediately.
A long run/model request/SSE does not extend its proof lifetime: subsequent
database operations obtain fresh admission at most 30 seconds after their last
live check. An unavailable authority after expiry fails closed. A newly arriving
request always checks again even within that interval.
The signed tuple is evaluated once through a statement initplan and reused by
the RLS predicates; it is never trusted across statements or transactions.

Authenticated content transactions use READ COMMITTED only. Convert the
existing repeatable-read executor-management array transaction to a callback
under this contract; retain atomic result shape and necessary lock semantics,
but reject stronger isolation options explicitly rather than silently honoring
a stale revocation snapshot. Each new statement sees committed session
revocations and claim-fence replacements. Expiry and authority are checked at
statement admission; an already executing statement is not retroactively
revoked. Bound each statement to five seconds and the short transaction to ten
seconds through server/driver cancellation and transaction-local timeouts.
Refresh authority again before external delivery or side effects and require
the still-current job fence or destination selection generation. Model calls,
provider dials and unbounded network work remain outside the content transaction.
The existing bounded browser-control gesture lock may hold its exact scoped
transaction for one CDP gesture within the ten-second transaction limit: fresh
authority is checked before the gesture, the locked session/grant belongs to
the admitted team, and subsequent persistence/response rechecks the current
scope/fence. This preserves control-transfer serialization without permitting a
whole browser session or model turn transaction. A two-connection test must commit
revocation or lease replacement between two statements: the second statement
in the original transaction is refused.

Same-scope nested work may reuse the pinned transaction and assertion only
within that transaction. A request to change scope is refused. A retry always
obtains new transaction facts and a new assertion. Any whole-request or
whole-run transaction, session-level SET, signing key readable from SQL, or
generic SQL mint operation is forbidden. The migrator installs keys and rotates
the deployment audience/key when cloning/restoring databases; database copies
cannot accept assertions from their source deployment.

### Required adversarial proof

Restricted-role tests must capture an A assertion with `current_setting` and
retain it in a session setting, then attempt to restore it during B on a
pool-size-one connection. B cannot query or write A. Repeat on another backend,
after commit and rollback, after transaction retry, with a changed database or
audience, expired admission, revoked session/capability and replaced/expired job
lease. Editing org/team GUCs, setting `row_security=off`, changing search path,
calling verifier/key functions and assuming another role must not bypass it.
Positive tests cover legitimate callback/nested transactions, lazy Prisma
queries, concurrent A/B requests and the native pg path on Prisma 6.19.3.

## Preserve v1 audit bytes; start independent v2 chains

The current hash payload includes `teamId`, `organizationId`, references,
metadata, timestamp and `prevHash`. Current writes and verification serialize
one organisation-wide chain. Changing those fields or checking a filtered
subset as one chain would corrupt or misrepresent historical integrity.

Add explicit `chainVersion` and a separate enforcement `owningTeamId` to audit
storage. Existing signed rows are v1; pre-chain rows retain an explicit
unchained epoch. Preserve every original payload field, timestamp, previous
hash and entry hash exactly. Historical `teamId` is a signed historical
identifier, not a mutable ownership field. It may name a retired synthetic
team or be NULL. RLS uses `organizationId` plus `owningTeamId`; ordinary serving
roles cannot update historical payload, hashes or ownership.

Before cutover, with old writers drained, a separate integrity operation checks
the complete v1 organisation chain in original order using the existing
canonical encoding. It records a sealed checkpoint containing version,
organisation, final digest and structural migration receipt digest. The full
checkpoint, row counts and failure identifiers are visible only to the offline
integrity operator. The operation has no member-facing API and no arbitrary
query/export interface. A broken historical chain is reported as broken and
cannot be sealed as valid or silently rehashed.

The checkpoint operation is a fixed paged reader of audit hash input columns
only, run using separate offline integrity credentials. Its role cannot select
message, file, agent, connector or other product tables. It cannot insert,
update or delete audit rows. The migration owner performs the ownership
assignment under a recorded migration, separately from verification.

An old row obtains `owningTeamId` only when all its structural content
references, including metadata references covered by the approved manifest,
prove the same real team. A free-text or cross-team historical payload that
cannot be proven safe remains quarantined in full. Never redact/rewrite it and
claim its original digest survived. Quarantine propagation also excludes
derived caches, embeddings, exports and attachments with ambiguous source
lineage. Quarantined rows still participate in the sealed v1 integrity walk.

Each real team gets a team-scoped v2 chain anchor: version, org/team and an
opaque digest of the sealed migration receipt. It contains no sibling count,
tip timestamp, resource ID or failure information. A v2 genesis has null
`prevHash`, and its canonical payload includes explicit version, exact org/team,
anchor digest and the existing event fields. Later rows link only to that
team's v2 tip. Advisory-lock keys and monotonic timestamps are per org/team/v2;
tip reads and writes use the scoped transaction facade. No new v1 append is
permitted after cutover. New rows have `teamId = owningTeamId` and both equal
the admitted real team.

An actually new Team needs no historical checkpoint. Append-only correction 319
captures a private receipt only when the fixed original AUTH209/219 exchange or
AUTH211 creation really inserts that canonical non-system Team UUID. It binds
the exact org/Team/external pair, authenticated control nonce/evidence, original
creation intent when present and actual backend/xid. Its receipt-only installer
derives the anchor under `nessie.audit.new-team-genesis.v1`, consumes that receipt
once and returns no metadata. Original human creation locks its retained SID;
post-wait database-clock checks and a deferred commit guard reject expiry,
retirement or selection changes. The lock-only session policy has a false write
check and permits no session mutation. The AUTH broker receives anchor INSERT
only, limited to that exact unconsumed original receipt.

An `ON CONFLICT` result is an existing Team and creates no receipt or anchor.
Offline/imported/unsupported inserts also create none. Missing legacy anchors
remain on the separate 1800 checkpoint/assignment namespace; signing in or
creating a new intent can never adopt or reset historical audit history. The
producer is internal metadata reached by the existing sign-in and Team-create
doorways. Audit append and verification remain on their existing surfaces.

The member-accessible `/api/audit-log/verify`, list, summary and CSV export
operate only on the selected team. The verifier reports v2 chain validity and
its own checked count/break ID. It reports legacy owned entries separately as
`legacyIndividualHashes` and pre-chain entries as `unchainedCount`; it never
claims that a filtered v1 subset proves full-chain adjacency. The individual
legacy check recomputes each owned row's v1 digest without following hidden
predecessors. The existing verification component explains these scopes using
its current surface; no additional integrity dashboard is added. Raw legacy
checkpoint/failure data is excluded from its DTO.

A later proven assignment of a quarantined legacy row preserves its signed
fields and hash, records a new offline signed ownership receipt, and appends a
v2 assignment event only in its destination team. It does not rewrite the
sealed v1 checkpoint, relink v2 history or grant access to related ambiguous
rows. Reassignment between live teams is not an ordinary content operation.

### Required upgrade and runtime proof

Build a v1 fixture with interleaved A/B rows, NULL and synthetic historical team
IDs, pre-chain rows and one ambiguous row. After upgrade assert original
payload bytes/hashes and complete-chain verification are unchanged; ambiguous
rows and their derivatives remain unreadable. Team verification must not call
hidden predecessors corruption or return their IDs/counts. Concurrent v2 A/B
writes produce two valid independent chains. Tampering with an owned legacy
payload is detected by the individual check; tampering with a v2 link is detected
only in that team's chain. Later quarantine assignment preserves old hashes and
adds exactly the destination team's assignment receipt/event.
