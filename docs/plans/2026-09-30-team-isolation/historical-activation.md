# Historical ownership activation

Status: required production gate. Core39 proves a fresh current schema; it does
not activate historical rows. The immutable canonical ownership migration
initially seals existing Team content. Promoting it without the following
operation would hide existing history and leave required original sources
unavailable. Production stays held until the independently seeded upgrade and
the reviewed deployment preview pass.

The existing owning surfaces remain Channels, Projects, Docs, Apps and private
assistant conversations. This is an offline data operation with protected
operator evidence. It introduces no serving backfill, compatibility reader,
new UI or identity authority.

## Frozen inputs and ownership

The database tranche owns the offline solver, bounded structural extractors,
assignment/quarantine receipts and the seeded upgrade. API/runtime owners
retain UOA verification, current admission and new empty per-Team home creation.
Neither boot nor the serving reconciliation CLI may scan and assign history.

Freeze the exact source revision, pre-cutover schema revision, reviewed
relation manifest, current ownership catalogue and extension manifests. The
historical manifest has 739 declared/SQL FK dispositions, 636 undeclared scalar
dispositions, 50 closed unions and 208 JSON/vector dispositions. Current named
extensions include CRM/import, private credential provenance, personal todo
principals and subscription restrictions; their published corrections remain
unchanged. Future learning models require their own reviewed extension before
they enter an activation run. A new unclassified model, interpreted path,
control kind or unique key stops compilation.

The migration utility reads only registered metadata columns and registered
JSON paths needed for this proof. It never infers local references from UUID
text, provider handles, names, actor attribution or arbitrary JSON. Evidence
reports contain opaque locators, closed reason codes and proof/revision hashes;
content, profiles, ciphertext and credentials do not enter reports.

## Root evidence

Each real Team requires its independently verified canonical organisation and,
for UOA, the exact stable external organisation/Team pair. Only the issuer API
verifies that pair; current membership or a selected browser cannot assign old
content. An unbound installation uses its explicit local organisation authority.

An existing canonical Project-Team edge is root evidence only when its full
organisation/real-Team binding is consistent. The private captured
`legacy_team_project_anchor` receipt may prove an unset Project-Team edge only
when exactly one non-system Team claims that Project, its own org/external pair
is independently verified, and no canonical or source proof conflicts. Two
claims, a synthetic org root, a conflicting canonical edge or an absent stable
binding produce quarantine. Preserve the original IDs; never pick the first
Team or clone a project.

Personal privacy requires the actual original owner and structural source,
independently of Team ownership. A private source cannot be admitted into a
shared destination just because both have the same Team. Historical credentials,
prepared inference consent, callback handles and configured grants also need
their original source/epoch receipts. A current SID, new mint, latest claim or
replacement provider pointer cannot repair missing original authority.

## Conjunctive fixed point

1. Capture a read-only metadata snapshot after old writers, listeners,
   delivery and queues are drained. Retain row/source revisions and an exact
   snapshot digest. Seal the separate historical audit checkpoint first.
2. Resolve every present declared, scalar, array, closed-union and registered
   JSON/source edge. Absence is valid only where the frozen contract explicitly
   permits it. Provider-opaque identifiers contribute no local edge.
3. Condense structural cycles. A cyclic component needs an independently
   proved root; every present parent/source proof must agree on one org/Team.
   A cycle cannot prove its own owner. Check all existing parent equations,
   cardinalities and original private audience before marking it eligible.
4. Propagate missing, conflicting, retired and quarantined sources through
   all descendants to a fixed point, including derived text, embeddings,
   snapshots, exports, file/object pointers and retained external frames.
   Quarantine wins over a local-looking owner field. Unknown provenance for a
   derived cache keeps it sealed; independently proved canonical source data
   is preserved and may be regenerated later under new genuine admission.
5. Preview the exact assignment and quarantine set. Record one original owner
   and proof digest per eligible row; unresolved rows remain sealed with their
   bytes intact. Later assignments require a new reviewed receipt and rerun of
   their complete descendant closure. No serving role clears quarantine.
6. Apply in one bounded offline transaction per proved connected component.
   Take the same Team metadata locks, lock its original source/rows in a fixed
   order, and compare every revision/digest to the preview. A changed row,
   missing source, different edge or new collision aborts the component.
   Stamp only canonical ownership/privacy sidecars and active/sealed state.
   Validate all final reference/parent predicates and deferred constraints
   explicitly; the migrator's trigger exemption is never a substitute for
   validation. A second identical apply changes nothing.

Empty per-Team system homes may be created from code-owned blueprints only
after the real binding is admitted. Old synthetic homes and unknown histories
remain sealed. Safe ordinary project/channel/message/document history keeps
its original IDs and body bytes exactly once in its proven Team.

The offline solver in `packages/db/scripts/lineage/solve.ts` implements the
conjunctive ownership and private-audience decision over a frozen metadata
snapshot. Its iterative cycle condensation handles large source graphs without
recursive stack growth. Decisions are immutable and deterministic; they retain
the original revision and root-proof digests for later preview validation. It
has no database writer, serving export or permission to accept a root as true.
Registered source extraction, independent root verification and atomic apply
remain separate required boundaries.

The current committed schema replay plus the solver passes 158 checks with
zero skips on an owned fresh PostgreSQL fixture. Solver cases include rooted
and rootless cycles, conflicting owners, missing and quarantined sources,
private-to-shared refusal, unsupported provenance and a 12,000-row cycle. This
proves the algorithm and current restricted catalogue; it does not constitute
the independently seeded historical database activation below.

## Historical audit and bytes

Use a separate bounded integrity reader with only the original audit hash-input
columns. It has no product-content, mutation or arbitrary query interface. Walk
the complete organisation v1 chain, including quarantined rows and interleaved
Teams, using the existing canonical v1 codec. Preserve every hashed input,
timestamp, predecessor and digest. Broken chains are reported and cannot be
sealed as valid or silently rehashed.

Ownership writes use only `owningTeamId`/state sidecars for v1. The original
hashed `teamId` remains unchanged. Preserve pre-chain rows separately. New
exact-Team v2 anchors contain only an opaque digest of the sealed migration
receipt; each Team starts and verifies its own adjacency. Serving legacy
verification computes individual owned hashes and never follows hidden sibling
predecessors or exposes global checkpoint counts.

Retain a protected pre/post payload/hash manifest and compare it exactly after
the full upgrade. Attachment/object and encrypted-column bytes remain at their
original captured identities. Exclusive proved no-IdP directory uploads have
their separately reviewed control relocation; ambiguous/shared pointers stay
sealed, and UOA profile bytes are never copied into a product identity store.

## Required independently seeded proof

Create a new owned disposable `_upgrade` database and apply immutable old
migrations only up to the pre-isolation producer revision. Seed real A/B Team
roots and safe project/channel/message/document descendants; a uniquely
claimed inverse-only Project; conflicting/multiple inverse claims; org-only,
synthetic and orphan roots; a rooted consistent cycle and an unrooted cycle;
mixed/private-parent lineage and derived caches with missing source proof.
Include every registered JSON/union contract family and extension type.

Seed interleaved v1 A/B entries, legacy NULL/synthetic Team fields, pre-chain
entries and ambiguous metadata with real computed original hashes. Record
private pre-upgrade payload/hash fingerprints before any new migration. Then
replay every current immutable migration in lexical order, verify exact
checksums, run the preview and apply only the proved components.

With five restricted logins and genuine original A/B admissions, prove safe
history is reachable only in its original Team; guessed sibling IDs/native SQL
and peer administrators cannot reach private history. Every ambiguous source
and derived descendant stays sealed. New writes cannot use missing owners or
change a proved owner. Prove original byte/hash equality, independent concurrent
v2 chains, observed real source-lock/revision races, replay/idempotence and
failure rollback. A separately tampered v1 fixture must fail the checkpoint.

Run the full current catalogue/role/FORCE/uniqueness proof against that upgrade
fixture, plus the actual API/worker original-source and existing-home positives.
The fresh core39 proof is separate evidence; it cannot replace this seeded
upgrade or a deployment-specific reviewed ownership preview.

## Deployment decision

Only immutable-schema installation, offline preview/application, restricted
login/verifier provisioning and original-source startup form the complete
backend cutover. Confirm the saved rollback backup, drained old writers,
checksums, receipt digest, original history fingerprints and startup before
releasing traffic. Reopening an org-wide reader, using a broad service role or
guessing missing ownership is never a recovery step. Client-only verified
deployments remain separate from this backend gate.
