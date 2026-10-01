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
The earlier bounded historical rerun exposed `42P01`, relation `projects`,
routine `parserOpenTable`: the fixed offline writer's restricted search path
was inherited by `protect_archived_board_tasks`, whose original projects/boards
references were unqualified. The forward `180050` correction qualifies exactly those three
references as `public.projects`/`public.boards`; it asserts the complete original
registered body and the complete native function attribute row except its
source body (including owner, ACL, configuration, security mode and cost), then refreshes only that function's
definition contract. Every original guard predicate remains byte-identical.
Frozen 1800 and 311 remain unchanged; this correction has no new function,
source family, activation permission or historical-adoption exception.
Its once-only installation on the owned fixture passed the exact checksum,
unchanged full function attributes and all five catalogue checks. The following
historical rerun has six passes and seven failures with zero skips. The first
failure is now confirmed as `P0001`, routine `exec_stmt_raise`, exact static
reason `BOARD_ARCHIVED`, in `public.protect_archived_board_tasks` through the
fixed `offline_stamp_activation_row` and `offline_apply_component` calls.
Qualifying the references did not change this original archived-board predicate.
The earlier saved sanitizer retained no reason or function context; both prior
and current failures remain preserved. This native refusal is a cutover blocker
and is not evidence that the binding correction passed. No broader guard
exception or further migration was attempted in that checkpoint.

The forward `180060` correction admits only an UPDATE of the exact reviewed
Task's ownership/state sidecars. It requires the original offline data-owner
membership and native PID/xid/batch/preview/unapplied row permit, with the full
OLD revision and database-generated NEW state still NULL. The actual staged
decision must either activate the reviewed original Team without replacing an
existing owner, or seal an unchanged quarantined row. Every content, board,
person-owner and native reference field stays equal. The complete old archived
content branch remains byte-identical, including its ordinary update/delete
refusal. The migration validates the registered old body and all nonbody
function attributes, then refreshes only that definition's contract; it adds
no role, grant, helper, source or historical adoption rule. The existing private
permit metadata rights are used under the original offline invoker. Its fresh
pre100 fixture includes genuine archived Board/Task bytes and tests missing,
copied, wrong PID/xid/preview/cursor/revision/applied permits, forbidden content
and owner changes, and the generated-field refusal before full reviewed
application. The final fresh owned replay of 549 migrations passes all thirteen
historical checks and the separate three-check private-binding regression with
zero failures, cancellations or skips. All five restricted catalogue checks
pass afterward; both owned cohorts' pools and children closed and their database
connections drained. The prior eleven-pass/two-failure archive regression is
preserved: it incorrectly attempted to activate a Task whose actual reviewed
decision was quarantine, and the native guard correctly refused it.

There is a separate historical reachability blocker. The immutable custom-field
producer makes `Task.field_values` JSONB NOT NULL with default `{}`. Frozen 1800
marks every nonnull value except JSON null `SOURCE_PROVENANCE_UNPROVEN`, including
that normal empty default. Those tasks retain every original byte and stay
sealed. The reviewed successor contract may recognize only exact `{}` as a
structurally reference-free field dictionary, under the fixed producer checksum,
registered column/JSON contract and every existing canonical lineage, private
audience, revision and reviewed transaction guard. That contract supplies no
Team or actor authority, and it never claims that an individual row was written
by the default. The narrow `180070` successor replaces only that one original
snapshot refusal conjunct. It checks the exact installed `20260906110000`
checksum, the original complete registry digest and the native JSONB/NOT NULL/
default `{}` column contract. Its compiler checks the exact registered
`Task.fieldValues:TYPED_REFS` annotation under that same digest. Nonempty objects,
scalars and arrays still quarantine, and an empty object with contradictory or
quarantined parents gains no ownership. The installed original function body,
owner, ACL and all nonbody attributes must match; only its definition digest
changes. Equivalent header syntax and bounded whitespace retain the native
NULL default parser position, so no function attribute is excluded from the
comparison or rewritten through the system catalogue. The final fresh replay
of 554 migrations passes all thirteen historical checks and the three-check
private-binding regression with zero failures, cancellations or skips. The
ordinary empty Task and the private Agent-linked Task activate through the
complete reviewed operator; nonempty/scalar/array JSON, a child of quarantined
Task data and contradictory Board/Project ownership remain sealed. Original
custom-field/content/owner/reference/audit bytes are preserved. The new pre100
fixture uses actual schema defaults, exercises checksum/registry/schema
tampering in rollback-only transactions and checks original private Task reads
against peer and sibling refusals. All five restricted catalogue/role checks
pass afterward and all three owned rehearsal databases have zero other
connections; every child, pool and checker closed before slot release.
The first test failures remain preserved: the native JSONB index correctly
blocked an incompatible type before the test's expected snapshot rejection;
an ordinary Agent's malformed home did not invalidate a Task's different
canonical parent edge; and a copied-backend probe was placed after the original
structural statement lock. The corrected tests preserve the index, use an
actual quarantined Task parent, and probe the copied backend before taking that
lock. Exact 180070 SQL remained unchanged through every rehearsal.
The focused regression now invokes the actual full v1 checkpoint producer.
Its initial PA fixture had no Project source, so the conjunctive lineage
correctly quarantined it before helper assertions. The source-corrected case
uses an ordinary private specialist's actual Project, owner and exact native
home, while explicitly checking that the unrooted PA still quarantines. Its
last native run refused the ordinary Agent initializer before reaching the
binding checks: the test incorrectly supplied `dm_only` for a non-system
shared-kind agent. The fixture now uses the genuine ordinary `shared` surface
policy while preserving private visibility and its original owner and Project.
That test-only correction has no complete native result.
The earlier following focused rerun reported no initializer refusal, but its
single test was cancelled at the combined cohort's 60-second deadline:
zero passes, zero failures, one cancellation, zero skips. It does not establish
any private-binding helper or activation positive. Both child processes ended,
the owned database had zero other connections, and the verification client
closed before the slot was released. The final fresh 180060 replay subsequently
passed the complete private-binding regression: the original ordinary private
home remains reachable by its owner, peer/sibling access refuses, and the
unrooted PA stays quarantined. That positive does not adopt unresolved PA history.
Protected test diagnostics retain stable native error identifiers, exact known
static RAISE literals and approved function names only. SQL, details, parameters
and row values are never emitted, and production error normalization is
unchanged. The held transaction/pending query always
settle before any next statement. The final historical and focused actual
proofs now pass as recorded above; this is not a production activation claim.
The pure diagnostic/lineage cohort passed 13 checks with zero failures or skips;
its Turbo type/unit graph passed all five tasks. Focused source/documentation
lint and both exact correction compiler reproductions pass. Current native
logs and a hash manifest live in the protected external fixture evidence
directory, outside the worktree.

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
Only explicit fixed `--draft-activation-overlay`, `--draft-browser-teardown-overlay`,
`--draft-archived-task-overlay` or `--draft-empty-task-fields-overlay` options
include their named unpublished 1800, original browser, 180060 or 180070 bytes,
with their exact hashes recorded;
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

The earlier owned rehearsal passed 13 actual upgrade tests with zero skips.
It includes all five restricted catalogue/ACL proofs, observed real audit and
source lock waits, tampered v1 refusal, protected CLI preview/apply, exact
backend/xid permit refusal, safe private and rooted-cycle activation, unchanged
body/audit witnesses, exact generated FK and nullable-delete behavior,
idempotence, raw SQL/Prisma sibling/person denial and independent v2 genesis.
This remains separate from the deployment-specific original binding and
quarantine preview. It does not replace the current combined-baseline rerun
recorded above. The current 180040/180050/180060/180070 combined cohort also
passes all thirteen checks and the separate private-binding regression, closing
the schema-default empty Task JSON retention regression. Deployment-specific
original bindings, quarantine review and application verification remain
separate release gates.

The earlier activated owned upgrade fixture also passed the complete
160-check database foundation with zero skips, including ordinary expiry
reducers, private credential recovery and the configured-run terminal path.
The local claim test producer performs fresh confirmation of the exact original
receipt before each new scope. It proves renewal after an earlier admission
expires, refusal of the old scope, and refusal after original source retirement.
Content transactions retain the ten-second ceiling; repeated-prepare checks run
in a separate bounded transaction instead of extending the terminal writer.
Compiler reproduction, focused lint, default and historical type checks, and
migration/test-discovery checks pass. Published migration bytes remain intact.
That earlier foundation run is separate from the final 554-migration historical
and private-binding proof recorded above.

## Deployment decision

Only immutable-schema installation, offline preview/application, restricted
login/verifier provisioning and original-source startup form the complete
backend cutover. Confirm the saved rollback backup, drained old writers,
checksums, receipt digest, original history fingerprints and startup before
releasing traffic. Reopening an org-wide reader, using a broad service role or
guessing missing ownership is never a recovery step. Client-only verified
deployments remain separate from this backend gate.
