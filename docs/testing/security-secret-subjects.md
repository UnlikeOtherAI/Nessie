# Security secret subject migration

Migration `20261107231500_secret_uoa_subject_authority` adds nullable
`Secret.ownerUoaSubject` and `SecretGrant.principalUoaSubject` references and their
lookup indexes. It preserves UUID scope/principal keys, uniqueness, canonical
references and every Infisical namespace path.

A bound organisation has a non-null, nonblank `Organization.externalOrgId`.
Backfill joins only existing UUID anchors to `User.uoaSub`, copies a nonblank
subject verbatim, and never reads email, profile, roster or membership copies.
Only personal secrets and user grants qualify. Unresolved references stay null;
the bound runtime must deny them. Local/unbound installations retain UUID
semantics and null subject fields. Constraints prevent subjects on other secret
scopes or grant principal types.
Only a NULL organisation binding may enter the supported local runtime path.
Non-NULL blank/whitespace bindings must be rejected before local role reads.
Padded nonblank historical subjects are copied verbatim and deliberately fail
closed if fresh UOA data differs; reconciliation must be explicit.

C04 owns fresh UOA actor/target authority and the application changes. Reads must
never create a principal anchor. A write may use an existing stable anchor only
after authoritative target validation. Rollback retains these columns and cannot
restore legacy membership readers. This migration does not implement secret
save/use/delivery, which remains T13's separate boundary.

Run `DATABASE_URL=… pnpm exec turbo run test:secret-uoa-subject-authority
--filter=@nessie/api --concurrency=1` against an isolated migrated database. The
test executes the actual migration over transaction-local legacy tables and
checks bound, unbound, unresolved and non-user cases, original namespace values,
and invalid subject/type writes. No vault value or live UOA call is used.
