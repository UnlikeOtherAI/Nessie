# Historical ownership activation

Status: required production gate. Core 39 proves a fresh current schema; it does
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
unchanged. The eight Learning models use the named `reviewed-learning-storage-v1`
extension and the exact immutable 170030 correction; future models require
their own reviewed extension before they enter an activation run. A new unclassified model, interpreted path,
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
6. Apply the whole bounded reviewed batch in one offline transaction, processing
   its condensed components in parent-first order. The ceiling is 50,000 rows
   and 64 MiB of metadata, with at most 4,096 rows per component. Larger deployments
   require a separately reviewed bounded partition; the operator never silently
   truncates one. Take the same Team metadata locks and lock original source/rows
   in a fixed order. A changed revision, missing source or collision rolls back
   the entire application. The exact preview, backend PID and full transaction
   ID bind a private permit; its deferred commit check revalidates original rows,
   bindings and the complete v1 byte witness, then removes the permit.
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

The native snapshot's source array keeps its exact database-collation order
through preview staging and signed receipts. The parser independently checks
its bound, registered locator namespaces, scalar format and duplicate sources.
Only a detached graph copy sorts this explicitly set-valued field for internal
comparison. It never rewrites the captured snapshot, revision/byte digests,
root evidence or audit order. Source permutations preserve the graph result;
an omitted, added or changed source still fails the native snapshot comparison
before staging or application.

The append-only `180040` binding-state correction retains the exact original
PID/xid/batch/preview/row permit and native previous revision. PostgreSQL makes
the generated `active_reference_state` NULL in a BEFORE UPDATE row; the helper
excludes that field only from its immutable delta comparison, never from a
snapshot or revision digest. An eligible binding still needs every original
person/home/parent check. A staged quarantine may only set sealed while every
original owner, principal, home, reference and content field stays unchanged.
This private migration-only helper creates no human scope or serving grant.
On the existing owned upgrade fixture, its exact checksum, unchanged invoker
owner/ACL, absence of serving execution and all five restricted catalogues pass.
The historical rerun still fails before its observed source-lock witness; the
focused regression initially stops before helper assertions because its new
Organisation has no original audit checkpoint. The fixture now invokes the
actual full v1 checkpoint producer. Pending-application failures expose only
stable native error identifiers, and the held transaction/pending query always
settle before any next statement. Final historical and focused actual proofs
remain pending; this correction is not a production activation claim.

The prior committed schema replay plus the solver passed 158 checks with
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
The fresh core 39 proof is separate evidence; it cannot replace this seeded
upgrade or a deployment-specific reviewed ownership preview.


## Physical FK and private-binding activation

Core 1010's original composite keys included a child's actual sealed state.
That let a sealed contradictory child pin a valid parent to its sealed tuple.
The 1800 correction freezes every exact registered physical ownership FK,
including each original delete-column list, action and deferred/validated
status. Its generated `active_reference_state` is `'active'` only when the
child is active, and otherwise SQL NULL. The FK's source state uses that
column; its target still uses the actual parent state. Active children retain
exact native-key/org/Team/active-parent enforcement. Sealed or quarantined
children no longer prevent safe parents from activating. PostgreSQL prohibits SET NULL on a FK containing a generated column. Each
nullable case therefore retains its exact native-key SET NULL column list in
a separate deferred FK; the generated-state composite uses deferred NO ACTION.
A real delete clears only the original nullable pointer and preserves the
owner/state. The frozen ledger covers 480 ownership FKs, including 139 such
nullable effects, over 213 source tables. Native IDs, scalar references and
existing Org/Team bytes are untouched during activation. This adds no source
validator, parent validator or RLS exception, and callers cannot write the
generated column. Table contracts are recorded again after the fixed DDL.

PostgreSQL presents a stored generated field as NULL in `BEFORE NEW`, even
when its final value remains active. Nine exact existing BEFORE guards have
their original committed function bytes frozen in a separate manifest. Their
whole-row comparisons exclude only `active_reference_state` from both rows;
the actual isolation state, owner, original source, credential epoch and
private content remain compared as before. Original owners, ACLs and every
source/effect predicate remain unchanged. The current maintenance reducers,
configured-source capture, MCP terminal transaction and prepared-editor
updates must pass their ordinary restricted PostgreSQL proofs after this
structural correction. It adds no serving or private-content grant.

An ordinary private AgentBinding may be stamped only by its exact staged,
reviewed row permit in that same application transaction. The old pointer,
principal and body stay unchanged; its original intrinsic owner, exact home
key, home type, sole original member and all staged private audiences must
agree. Every normal serving branch of the immutable 34 private binding guard
remains intact. A migration role has no general private-binding exception.

Old ownerless system Personal Assistants cannot establish an original person:
the real pre 100 constraints required a system PA and prohibited its owner.
Those agents, homes and descendants stay sealed. A current user's SID, a PA
membership or the organisation owner cannot adopt them. Genuine new per-person
PA homes are created through the current API factory. The seeded byte witness
also records the exact main 120000 producer's intentional `todos_enabled`
false→true change on the old PA; it is the sole explicit configuration
transition, separate from unchanged content, references and audit hash inputs.

## Protected operator and repeatable fixture

`pnpm --filter @nessie/db historical:activation preview <manifest> <preview>`
creates a protected metadata preview. Its closed manifest contains only version,
registryDigest, backupDigest, drainDigest and independently verified bindings.
Each binding names native org/Team IDs, its explicit local-installation or
independent UOA-directory receipt kind, nullable exact external IDs and a proof
digest. It contains no profile, credential, body or membership copy. The
operator validates exact existing bindings; the issuer receipt must already
have been independently verified outside this utility. Existing local Team
ownership is not a login or first-install authority.

Both paths must be absolute, outside the checkout, in a private directory;
input/output files have private 0600 permissions and are bounded at 64 MiB. Output
is created exclusively. The saved preview contains opaque row keys, closed
reasons, source/root digests and the exact database preview digest. It exposes
no historical content or encrypted bytes. Review the deployment-specific
eligible/quarantine set, including unresolved PAs and unsupported JSON/union
lineage, before invoking
`pnpm --filter @nessie/db historical:activation apply <preview> <reviewed-digest>`.
A substituted digest, changed source, different transaction or copied row permit
refuses. The operator checks the installed 1800 checksum and every current
catalogue through its genuine restricted runtime/AUTH/POLICY/DISPATCH/DESCRIPTOR
login. It never impersonates a serving identity with the migrator.

Provision a separate historical fixture through
`pnpm --filter @nessie/db fixture:historical-upgrade --local-identity`, using an
existing protected owned fixture's migration URL, role prefix and signing-key
file reference. The helper refuses shared/production names, creates unique own
logins/database, replays the complete committed lexical manifest with exact
checksums, and seeds real old data immediately before core 100. Its protected
external migration manifest records the exact Git revision and every checksum.
Only an explicit `--draft-activation-overlay` can include unpublished 1800 bytes;
the normal mode uses committed bytes exclusively. It never rewrites migrations
or mutates another fixture. Load its 0600 environment, export its own
`NESSIE_TEST_HISTORICAL_SEED_FILE`, then run
`pnpm exec turbo run test:historical-upgrade --filter=@nessie/db --concurrency=2`.
This mandatory proof has no skip path and is separate from ordinary package
tests, whose runtime fixture has no pre 100 history.

The current snapshot extractor covers the frozen 305 catalogue and named eight
Learning models. It resolves registered native/scalar/array references and the
implemented closed unions. Nonnull JSON requiring an unimplemented provenance
projection, unsupported union variants, unproved configured/credential sources
and derived caches receive `SOURCE_PROVENANCE_UNPROVEN`; they remain sealed.
Sealed/unclassified mixed-model rows also appear in the quarantine set; only
genuine active typed control/descriptor rows with NULL-Team placement and their
source digest stay outside it. These dispositions are visible in the preview, not silently inferred from UUID
text. This conservative foundation does not establish positive historical
reachability for every 208 JSON or 50 union family. Deployment-specific review
must identify any required safe source projection still missing before cutover.

The complete owned rehearsal passes 13 actual upgrade tests with zero skips.
It includes all five restricted catalogue/ACL proofs, observed real audit and
source lock waits, tampered v1 refusal, protected CLI preview/apply, exact
backend/xid permit refusal, safe private and rooted-cycle activation, unchanged
body/audit witnesses, exact generated FK and nullable-delete behavior,
idempotence, raw SQL/Prisma sibling/person denial and independent v2 genesis.
This remains separate from the deployment-specific original binding and
quarantine preview.

After activation, the same fresh owned upgrade fixture passes the complete
160-check database foundation with zero skips, including ordinary expiry
reducers, private credential recovery and the configured-run terminal path.
The local claim test producer performs fresh confirmation of the exact original
receipt before each new scope. It proves renewal after an earlier admission
expires, refusal of the old scope, and refusal after original source retirement.
Content transactions retain the ten-second ceiling; repeated-prepare checks run
in a separate bounded transaction instead of extending the terminal writer.
Compiler reproduction, focused lint, default and historical type checks, and
migration/test-discovery checks pass. Published migration bytes remain intact.

## Deployment decision

Only immutable-schema installation, offline preview/application, restricted
login/verifier provisioning and original-source startup form the complete
backend cutover. Confirm the saved rollback backup, drained old writers,
checksums, receipt digest, original history fingerprints and startup before
releasing traffic. Reopening an org-wide reader, using a broad service role or
guessing missing ownership is never a recovery step. Client-only verified
deployments remain separate from this backend gate.
