# Original notification producer commit

Status: required AUTH221 design; not implemented or a release proof. The home
remains the existing private alerts and notification delivery paths. No new UI
or parallel producer is introduced. The candidate migration name is
`20260930170050_original_notification_producer_commit`, after AUTH212 and the
reserved AUTH220 correction. The DB specialist approved that order in
`learning-notification-review.md`; implementation and actual proofs remain required.

The current independently admitted recipient fixes which person and selected
Team owns a write. Fresh author checks before and after that callback do not
alone serialize author retirement against its eventual database commit.
DeepCRM notifications and API attention producers need one fixed dual-source
effect inside the actual recipient transaction.

## Original ledger

The input is the existing AUTH212 private family-use receipt `id` and `fence`,
retained inside `originalRecipients` and the active recipient callback. It is
not a caller-supplied author, recipient, Team, session or family tuple. AUTH212
already records the issuing original author control, exact recipient SID and
scope generation, subject/version, org/Team, family/generation and original
registered endpoint/selection generation. The recipient admission comes from
that receipt after a real UOA renewal and fresh membership checks.

The application consumer takes zero arguments. It uses that retained handle
only while the independently admitted original recipient callback is active,
inside its explicit restricted Prisma transaction. It cannot run in a separate
implicit transaction or return a new admission, signer, tuple or ordinary
database client. A copied projection, another author, a replacement recipient
session, or a different Team cannot enter this callback.

The scoped Prisma facade exposes `assertExplicitAdmittedTeamTransaction()` as
a zero-argument check of its private original callback unit. Implicit single
queries cannot establish that unit, and it expires when the callback ends. This
check exports no source, client, setter or transaction handle. It is a
prerequisite for the fixed consumer, not the dual-source SQL permit itself.

The fixed SQL consumer sees the actual installed recipient scope and this
opaque handle. Its private owner may read and lock only the source, session,
subject version, family epoch and registered selection metadata needed for
this check. It may not read content, profiles, encrypted credentials or raw
device tokens. Serving roles cannot inherit or assume that NOLOGIN owner.

It validates the original author source for its actual authority kind, the
exact recipient SID/generation and subject/version, consumed family receipt
and resulting epoch, endpoint registration, and the same active org/Team. A
configured source retains its actual original job claim, grant, source fence
and current canonical parent; a different job cannot adopt that authorizer.
Expiry uses the database clock after every lock wait. A new receipt, family,
session or selected Team is never substituted when an original pin is stale.

## Commit sequence

1. Re-admit the retained original author and independently admitted recipient;
   keep the originally captured roles and private audience. Remote membership
   and preference results must be rechecked after their real waits.
2. Enter the recipient's explicit content transaction. The zero-input consumer
   locks both original authority sources and registration metadata in a fixed
   order, then validates their exact generations and database-clock budget.
3. Perform the existing private alert, scoped publication and enqueue effects
   in that transaction. No author-frame write may be adopted by a recipient
   merely because both people belong to the organisation.
4. Recheck original live roles and the fixed SQL permit before commit. The
   permit is bound to the actual backend and transaction id; it cannot escape
   to another transaction or become a continuation capability. If retirement
   wins the lock race, all effects roll back; if the effect owns the source
   locks first, retirement waits for that transaction to finish.

AUTH221 does not authorize a successor job, terminal MCP health delivery or
arbitrary content sharing. Those need their own exact source and private
audience. OS payloads remain generic and badges remain selected-Team scoped.

## Required actual evidence

Use genuine AUTH212 source capture and independent recipient admission with
restricted database roles. Prove normal own-Team delivery, same-human sibling
Team denial, private audience denial, copied-handle and other-author refusal,
and original author, recipient, family and endpoint retirement. Held effect
tests must observe the real lock wait and assert that no alert, publication or
queued job survived the failed commit. Also prove that a revocation attempting
the original source after the effect's final recheck cannot slip between that
check and commit. Direct serving SQL must reveal no private receipt, profile,
credential bytes or notification payload through this fixed purpose.

Source-only freshness tests and recipient rollback tests remain useful,
separate evidence; neither establishes the dual-source commit property.
