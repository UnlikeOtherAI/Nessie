# One Nessie Computer installation, separate team connections

Status: source/design checkpoint; no runtime or authorization change. Automatic
maintenance depends on the [UOA enrollment contract](2026-11-10-computer-uoa-enrollment-contract.md)
below being implemented and verified upstream. Neither that contract nor a
protected installation identity is present in the inspected baseline. Do not
enable a compatibility path in their absence.

Baseline: Nessie `72bf7b336154b91f1d12743b8ae305bc558a1ef7`, public Computer
source `f04c156c3121bf8c7bebd74fb94958e0c2888b58`, and exact deployed UOA source
`3cda997dead4e0e1ce79b7733c645e891c517472`. Runtime observations supplied to this
task are retained evidence, not new production verification.

## What must change

A person installs Nessie Computer once, then connects teams to that installation.
Each connection has its own owner authorization, local permissions, team access
and current connection state. Reopening the app, reconnecting or retrying an
Add team response must not create another active Computer for that installation.

Routine renewal uses the exact original still-valid machine authorization. A
security reset, device revocation or loss of team access stops new access. A
later human login cannot replace an earlier revoked proof without an explicit
authorization. Same-named machines remain separate. A name, address, inventory
or inference resource is never installation proof.

This repair does not change trigger, sponsor or effect ownership. It does not
issue agent grants, replace binding-editor or run-authorizer originals, or
change local-inference capacity accounting.

## What the source actually owns today

| Concern | Existing owner and consequence |
| --- | --- |
| Server Computer | `api/prisma/schema.prisma`, `Executor`: one organization, pairing owner/team, unique connection key, authorization revision and connection epoch. Assignments, grants, sessions, bindings and history refer to this ID. |
| Team connection key | `executor/src/pairing-code.ts:176` and `executor/src/pair.ts:446` generate a new Ed25519 key per pairing. `pairing-code-directory.ts` explicitly gives a new team its own key. This key is not installation identity. |
| Code claim and retry | `packages/executor-manage/src/executor-code-pairing.ts`, `claimExecutorCodePairing`: serializes the code and key, replays the same claimed receipt, creates a new `Executor` for an unclaimed new key. It has no authenticated installation reference. |
| Ordinary reconnect | `executor/src/daemon-connection.ts`, `claimExecutor`: signs a challenge with the saved connection key. `claimExecutorConnection` increments that row's connection epoch; it does not create a Computer. |
| Human pairing authority | `api/src/services/executor-pairing-identity.ts`: current UOA original plus live selected-team membership; UOA names are response-only. The API reduces pairing options to the selected team. |
| Original Computer authority | `packages/team-admin/src/executor-owner-principal.ts`: loads the pairing original, prepares live human admission outside locks and consumes it with the exact connection/key/owner/team under locks. Possessing the native connection key cannot replace this proof. |
| Recovery | `api/src/services/executor-owner-confirmation.ts`: only the pairing owner's explicit POST captures their current live proof after the selected-team check. GET only reports the need; it never writes a newer login into the Computer. |
| Team labels | `api/src/services/executor-team-names.ts`: public UOA team lookup plus exact organization placement; current source does not use a human login for the display names. Labels grant no access. |
| Local physical budget | `executor/src/local-inference-coordinator.ts` and `inference-resource-identity.ts`: separate owner-wide capacity/key/fence authority. Organization host enrollments already preserve the same pool. It is not a general installation identity. |
| Native custody epoch | `executor/windows-common/src/custody_store.rs`, `State.begin_inventory`: an owner/controller credential-protection fence. Its name `machineEpoch` does not make it a durable Computer identity. |

### One window does not mean one process

macOS already hands a second app launch to its running instance before creating
a controller or daemon (`NessieExecutorMenuBarApp.swift`).
`ConsoleWindowController` retains one owning window. `ExecutorConnections`
owns a controller per team and discovers saved connections in existing product
and legacy roots. The Mac app's state belongs to the OS user today; discovery
alone proves neither common original installation nor shared human ownership.

Windows installs one service and the tray uses `tauri_plugin_single_instance`
before building its UI. Its close action hides that window. The service
supervises separate team runtimes and records the pairing OS account; controls
for sessions and program approvals check that account. Linux's template service
and the CLI use per-connection directories. `daemon.pid` leases serialize each
connection, not the whole installation. These are legitimate background roles.

Retain the existing window handoff, daemon leases, process-generation checks and
credential fences. Prove any defect through launch/ownership behavior before
changing them. Do not kill processes or collapse per-team daemons to satisfy a
process-count rule.

## Installation identity and ownership

The following is a proposed implementation seam, not a delivered API or schema.

1. The protected native installation owns one persistent, random installation
   identity. Its native broker creates and uses an audience-specific key for
   each explicitly configured Nessie service. It survives app updates,
   controller relaunch and ordinary reconnect. No serial number, hostname, IP,
   OS installation identifier or cross-product hardware fingerprint is used.
2. The private control plane stores a product-specific `ComputerInstallation`
   reference and verified service-scoped public key. It stores no email,
   display name, avatar or membership. UOA retains all human and team authority.
   The installation row is outside an individual tenant only as product
   infrastructure; it cannot become a shared organization or an access boundary.
3. Existing `Executor` rows remain the stable connection/projection records.
   Add a nullable installation relation and an immutable enrollment relation;
   keep every existing ID, key, pairing team, grant, assignment, host binding,
   operation, audit reference, revision and capacity fence.
4. An OS account and UOA person are separate principals. Native admission proves
   that the approved local caller may use the installation broker. UOA proves
   that this person may authorize this exact team connection. Neither proof
   substitutes for the other. Multiple authorized owners can have separate
   connections to one installation without seeing each other's connections.
5. A new installation or explicit retirement gets a new identity. Missing,
   corrupt, copied, restored or ambiguously owned key material never silently
   generates a replacement that relabels active records. Recovery must reconcile
   the retained installation journal or require explicit reauthorization.

The native broker must prove installation continuity, caller/account admission
and replay resistance, not merely expose a signing oracle to arbitrary Node
processes. The exact protected paths and macOS/Linux multi-user broker ownership
must be agreed and verified before implementing this key. Retain existing
trusted bundle/service identities and native custody floors.

### Isolation and visible projections

The selected team's Computer inventory still starts with the existing exact
organization/team and viewer entitlement predicate. Join installation data only
after that predicate. Never enumerate sibling connections and then filter their
labels in the browser. No cross-organization counts, status, catalogue, capacity,
owner list or installation key is returned to a selected-team viewer/admin.

An owner summary may enumerate only connections independently admitted for that
person. A failed organization read stays unavailable; it is not an empty or
revoked organization. The local console may summarize connections the local
account may inspect through its existing native bridge. This does not authorize
a server-wide inventory endpoint or borrow another person's local session.

## Additive migration and concurrent connection rules

No SQL backfill can currently prove that different per-team keys came from one
installation. Do not merge the known Maxis rows from their names, addresses,
resource enrollment, owner reference or current uptime. A nullable relation is
truthful until new native evidence is available.

An eventual migration must:

- Add tables, nullable references and indexes without rewriting historical
  `Executor` primary keys, immutable originals or references. Preserve removed
  and revoked rows for history. Do not edit an already committed migration.
- Record an immutable adoption event only after a fresh server challenge is
  signed by both the protected installation key and the existing connection
  key. Bind purpose, exact service, installation, connection, key, connection
  epoch, selected organization/team, owner authorization and deadline. Consume
  that challenge once under installation and connection locks.
- Require live exact standing authorization in addition to dual key proof.
  Possessing an old connection key does not revive a revoked original. The
  held FullSend/UnlikeOtherAI cases therefore remain unadopted for authority
  until UOA explicitly authorizes their recovery. Metadata association alone
  cannot grant work or replace their proofs.
- Describe legacy adoption as proof of the current admitted installation
  binding. It cannot establish where a key was originally created. Conflicting
  bindings, copied state and insufficient evidence fail closed; no historical
  physical-origin claim is manufactured.
- Serialize initial install publication by its service-scoped key, then claims
  by installation, exact organization/team and authorizing subject. Enforce
  uniqueness in the database as well as with transaction locks. Same-claim
  retries replay the exact receipt. A duplicate active connection returns the
  existing entitled connection without resetting keys, policy or grants.
- Keep legitimate connections owned by different people separate. Retired
  connections are never silently resurrected. Reauthorization is a scoped
  successor event; previous authorization and termination history remain.
- If provably duplicate same-team connections already exist, preserve both
  original IDs and their references. Record immutable alias/projection metadata
  only after explicit conflict resolution; do not copy grants between them or
  choose a winner by newest timestamp. Active work cannot switch its transport
  identity through an alias. An alias grants no access.
- Make every backfill/adoption idempotent after response loss, transaction
  rollback, concurrent add-team requests and native/server restart. Repetition
  must not add an installation, enrollment or grant.

Connection lock ordering must be reconciled with the existing source, policy,
root and inference-resource locks before coding. Do not take new installation
locks inside the serial-board worker's existing trigger/effect transaction.

## Automatic maintenance and genuine reauthorization

The new machine authority is distinct from the existing human admission type.
Do not add a machine-grant branch that accepts a synthetic `UoaSessionIdentity`,
updates an old human epoch, or weakens `createUoaHumanAdmission`.

The daemon retries maintenance with its original installation/enrollment proof
and an idempotency key saved before the first request. A lost response is
reconciled to that same successor, not retried as a new enrollment. The server
prepares UOA authority outside protected transactions and consumes a process-local
receipt under the original connection/enrollment locks. Receipt consumption
checks exact source, audience, owner, organization/team, generation, revocation,
key, connection epoch and the absolute upstream deadline. No HTTP occurs while
holding effect locks.

Revocation delivery and bounded pull recovery invalidate held decisions on all
replicas. A denial fences new work; historical result/termination settlement
remains restricted to its original attempt. An outage holds queued work for
retry, preserving reservations and uncertainty. A later success cannot extend
an earlier cached deadline retroactively.

Automatic connection renewal changes transport credentials only within the
UOA-authorized original machine lineage. It cannot renew an agent grant,
binding-editor original, run-authorizer original, local background consent,
automation authorization or provider account by implication. Existing personal
inference prepare/consume and capacity admission remain independent.

Today UOA checks the original human credential epoch and original family. The
retained two older originals fail the epoch comparison. That fact does not date
the change or establish its cause. They must remain held. The existing explicit
owner-confirmation action is a human recovery path, not automatic maintenance.

## Existing homes and the eventual user flow

The owning home stays Nessie Computer's shared local console; menu/tray opens
its one window. Teams remain distinct connection rows with their actual access
and local capabilities. Replace ambiguous aggregate wording only where the
underlying aggregate behavior is proven. Do not add a second settings surface.

In Nessie, the home stays **Admin → Computers** and the existing computer detail
page. Project Computers, Your computers, the model chooser and Connected
accounts keep their existing scoped doorways. In a selected team, one eligible
installation projection opens that team's exact connection. No global machine
catalogue or new navigation framework is needed.

Healthy returning connections show no routine ownership prompt. A temporary
authority outage says that Nessie will try again. Real reauthorization names the
affected team and the next action, using a reason UOA actually supplied. An
unclassified 401 may say to sign in again; it cannot claim a security reset,
team removal or expired session without evidence. Revoked or removed team access
cannot offer a button that promises to restore it. Public text never mentions
epochs, executor IDs, fingerprints or daemon mechanics.

When the flow is implemented, update all seven UI locales, the existing
`nessie.works/docs/executor-setup` guide and the public Computer README/wiki.
The current design-only checkpoint deliberately changes none of those public
instructions: automatic enrollment is not available yet.

## Implementation and acceptance handoff

1. Parent coordinates and verifies the upstream contract first. Confirm its
   epoch/reset, ordinary logout, family rotation, reauthorization and reason
   semantics against code and actual supported interfaces; do not invent URLs.
2. Agree protected installation broker and wire compatibility in the public
   repository. Implement separate installation attestations without changing
   installed connection signatures. Public changes get their own scoped commit;
   the private repository advances its exact submodule pin.
3. Add immutable migration/adoption and exact machine admission in the private
   server. Existing `Executor` and local-inference host/resource interfaces stay
   stable. Parent coordinates any necessary shared seam before its alteration.
4. Wire normal maintenance and the existing local/admin flow. Preserve original
   held cases for acceptance; no reconnect, removal, host restart, proof/grant
   edit or manual confirmation is part of this implementation tranche.
5. On an explicitly released Maxis slot, use one immutable source root,
   concurrency 1 and heaps at most 5120 MiB. Export an explicit isolated migrated
   `DATABASE_URL`; invoke package gates through Turbo. No foreign source links,
   copied credentials, Minis build worker or general Fedora job.

Required evidence before calling the repair complete:

| Boundary | Evidence required |
| --- | --- |
| Migration continuity | Real PostgreSQL legacy/adoption fixtures; exact before/after IDs, keys, assignments, grants, host/resource IDs, revisions, fences and audit history; rerun and interrupted migration/adoption. |
| Concurrent creation | Barrier-controlled overlapping same-install claims/retries and different-team/organization claims; unique physical row and correct independent connections. Same label/different install remains separate. |
| UOA original admission | Real encrypted custody and actual prepare/consume with controlled UOA transport; original allowed, epoch mismatch, missing/revoked/expired family, wrong audience/key/team, stale receipt, revocation racing consume and outage recovery. No membership mirrors. |
| Scoping | Selected-team member/admin/owner, different organization, same person in two teams, multiple owners, unbound local install and retired/ambiguous installation. No cross-team counts or catalogue/status leakage. |
| Installed compatibility | Current protocol signatures continue to work; exact new native broker rejects unsupported/foreign callers, copied keys, stale challenge and conflicting adoption. Wire fixtures do not count as an installed binary. |
| Native ownership | Windows on Maxis, macOS on Mac, bounded Linux-specific acceptance on the appropriate Linux host. Relaunch/deep link reuses the owning window; permitted helper roles and one owner per team survive restart/update. No release/install in this tranche. |
| User flow | Headless real-component base/final fixtures at 1280 and 390 for changed states; navigation, renewal, lost reply, unavailable retry, explicit reauthorization and denial. Parent delegates the required fresh Opus naive-user review. |
| Delivery | Scoped lint/typecheck/build/tests, translations, affected public docs and release note. Parent owns integration, PRs, green merges and signed-in production/installed acceptance. |

The initial checkpoint starts no server, database, test worker or native process.
It does not establish installed, local-flow or production acceptance. The
resource reservation and verification handoff must be explicit before those
steps begin.
