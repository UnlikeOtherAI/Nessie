# Fixed original-source callback expiry

Status: release implementation plan, migration reservation `20260930170062`.
This completes AUTH220 source retention using the existing mechanical sweep, control
admission and private fixed-operation pattern. It does not expand runtime CRUD.

The fixed `learning_callback_expiry` sweep selects at most twenty active
`learning_source_grants` whose immutable expiry has passed. Candidate metadata
contains only ID, exact organisation/Team, expiry and creation time. The selector
and its revision hash enter the existing original sweep receipt and mechanical
source capture. No person, Team, cutoff, target or table is accepted by the
runtime service; it consumes only its installed original sweep.

The one fixed `pruneOriginalLearningCallback` operation receives the existing
receipt/fence/nonce/Boot proof and enters `dispatch_maintenance_begin`. It checks
current deployment, original Boot, claim, admission and mechanical source,
locks the exact target, then rechecks them and database-clock expiry. It erases
expired replay children, the original private capture, then the public grant in
that order, within one bounded transaction. It never deletes evidence, reviews,
memories or any other agent's content. Another team's or live grant is refused.

Use a dedicated NOLOGIN/NOBYPASSRLS erasure owner with column-only metadata reads
and fixed DELETE policies. Serving roles receive no table DELETE, private replay
read or new generic authority issuer. Row policies bind the actual admitted
receipt, target, revision, organisation, Team and fixed operation. Immutable-key
UPDATE privileges permit locks only; WITH CHECK false prevents edits.

Before completion and at deferred COMMIT, verify the original Boot, deployment,
claim/lease/admission, source grant and current signed control using the current
database clock. Completion's settled receipt is checked as the original terminal
receipt, not reconstructed from caller JSON or a newly selected target. A wait or
COMMIT that outlives the original proof rolls all three deletions back. Target
expiry cannot be extended or caller-selected. Replay deletion cannot revive a
proof because its source and original lifetime are also expired.

An AFTER DELETE constraint trigger, DEFERRABLE INITIALLY DEFERRED, enforces the
COMMIT check against the original settled receipt's effect-terminal state. It
does not use the ordinary helper that requires an unsettled receipt. Historical
pre-AUTH220 replay rows with NULL grant references are deliberately deferred;
they are not source-backed callbacks and this operation cannot select them.

Append SQL after immutable170060/170061. Compiler wrappers preserve every old
selector/source branch and register exact changed function/table contracts, including the three existing
control helpers whose ACLs grant the dedicated erasure owner their fixed calls. The
API maintenance loop uses its existing process runtime and a one-minute cadence.
There is no new member-facing UI: this is machine-only lifecycle cleanup behind
the existing Memories surface. Current callback-source and replay tables remain
inaccessible to ordinary runtime queries.

Register the fixed kind in the sweep manifest and mechanical graph, preserving
the dispatch311/313 baselines. Grant the selector owner only candidate ownership,
isolation state, ID and expiry/creation
metadata columns with a fixed SELECT policy. Wire the closed runtime method and
API maintenance task, and retain the compiler's 500-line migration limit.

Replay rows remain identity-control metadata without copied tenant fields. Their
fixed DELETE predicate resolves ownership through the immutable grant/epoch
foreign key and the admitted private capture. It returns only a Boolean, and
the deferred trigger retains the same original target after that parent is
erased. Clearing or substituting the control assertion cannot skip COMMIT checks.

The draft compiler, closed runtime method and native expiry tests are written,
including observed target-row lock waiting and expiry before COMMIT. The
concurrent cleanup case currently uses two runtimes in one process; independent
process proof remains pending.
Focused source types and lint pass. Kimix identified a timestamp serialization
mismatch: the grant predicate now retains the original timestamp column types,
and private timestamptz capture expiry is explicitly normalised to UTC. Selector,
effect and deferred checks pin UTC. Native proof remains pending; the review
approves only after that correction and native verification. The draft migration is not frozen or a release claim.

Required tests use genuine original mechanical admission and all five restricted
logins: expired owning-team success; live, sibling, copied, tuple-forged and
wrong-kind denial; direct serving read/delete denial; duplicate/concurrent
cleanup; child-before-parent integrity; target lock waits; natural Boot/claim/
control expiry at effect and COMMIT; rollback and two process replicas. Frozen
AUTH220 bytes and complete lexical migration/catalogue checks must pass before
release. Remote Remember SQL isolation remains a separate activation gate.
