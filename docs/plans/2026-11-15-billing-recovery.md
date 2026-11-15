# Recover payment admission

Status: integration in progress; enforcement changes are not deployed.
Audited on Minis on 15 November 2026. No production financial state changed.

The owner confirmed invitation-time collection, regular paid default, a 14-day
transition for existing seats, all-seat collection when adding a person during
that transition, and role-appropriate recovery notices. The authoritative
requirements are in [payment admission](../standards/payment-admission.md).

At 13:08:59 UTC the existing read-only hosted audit was rerun as
`uoa-nessie-readiness-20261104-2231-nvzxf`. It confirmed the `at-cost` default
still uses PAYG and collection `NONE`, with zero Nessie tariff assignments,
subscriptions and seat contracts. The original configured Stripe test account
still returned HTTP 401 `api_key_expired`. This establishes current configuration,
not the identity or incurred usage of the reported organisation. The running
service revision was `uoa-auth-00370-4jx`; the retained audit job uses its own
image and the existing database/secret bindings.

## Recovered work

Fetched main revisions: Nessie `21ad03644d`; UOA
`f97f5a70666de71e44ee024af2654b7ebdf948c0`.

- Nessie `codex/billing-seat-onboarding-20261104`, head `f3fe0948b6`:
  50 commits outside main, 49-file candidate diff. Includes seat refusals,
  signup card registration and manual Stripe scripts.
- UOA's same-named branch, head
  `caf64b1abc0e76e2469c1854292a73194de66df8`: 38 commits outside main,
  94-file candidate diff. Owns anniversary subscriptions, seat-addition
  collection, invitation admission and retained payment recovery.
- Nessie `codex/seat-trial-storage-policy`, head `0fe7c9d5ae`, is separate
  unmerged trial/history/storage work, not an automatic inclusion in this fix.

A merge-tree check found conflicts in six Nessie files and eight UOA files.
Integration must preserve later organisation billing, invoice and recovery work.
Other non-ancestor billing branches remain; ancestry alone does not establish
that their patches are missing.

The Mac retains Nessie's `billing-provider-mac-20261104` worktree at
`23085b1f2f` and UOA's `seat-receipts-20261105` at `caf64b1a`. The latter
has untracked evaluation receipts/scripts. Both were inspected read-only and
preserved. The old reports also reference durable evidence under
`C:/Users/ondre/Documents/Codex/2026-11-04/nessie-billing-audit/`.

## Evidence and remaining gaps

The recovered 4–5 November audit found Nessie's default was `at-cost`, PAYG,
with `collectionMode=NONE`; regional seat tariffs were not assigned/defaults.
It reported an expired hosted Stripe test key. These are historical findings,
not a current production audit.

The customer photo dated 15 November shows zero credits, region required,
US$0.00/month, Not subscribed and usage awaiting reconciliation. It does not
identify the organisation or establish which supplier calls succeeded.

The candidate is insufficient as-is:

1. It charges on invitation acceptance; the confirmed requirement is collection
   when inviting, before activation, including all seats during transition.
2. `assignNewNessieOrganisation` requires tariff publication before organisation
   creation; the invitation trigger likewise exempts older organisations without
   the new arrangement. Existing unpaid accounts need a cutover into billing
   setup, preserving explicit exceptions and obtaining consent before charges.
3. Its provider evidence carries small additions forward below Stripe's minimum
   charge. That does not satisfy strict payment up front.
4. Its sandbox evidence does not prove hosted sign-in, mail, public webhooks or
   deployed billing state. The old report withheld release for those checks
   and review of commercial configuration.

## Authority and delivery

UOA owns membership, readiness, tariffs, payments and balances. Gate invitation
issuance, acceptance and direct membership writers there. Do not duplicate card
or subscription state in Nessie or treat a UI check as enforcement.

Ledger reaches UOA's reservation service before commercial dispatch; UOA
selects prepaid versus PAYG from effective tariffs. Verify deployed terms and
every dispatch path. Zero credits must not authorize uncollected PAYG costs.
A saved card and a funded reservation are separate requirements.

Voice has UOA reservation/claim boundaries in
`api/src/services/voice/telephony/phone-paid-admission.ts`; number acquisition,
SMS, renewal and transferred legs each still need their own verification.
Browserbase uses the connected account's key through
`packages/browser-cloud/src/session-foundation.ts`. Establish who pays:
customer-owned accounts must not be double billed, and platform-funded sessions
need a UOA reservation contract. Personal subscriptions/local inference remain
separate funding paths.

Delivery order:

1. Identify the affected organisation and inspect its current effective terms,
   collection readiness and incurred usage without exposing private content.
2. Implement confirmed invitation timing. Integrate UOA's recovered work with current main,
   adding existing-account cutover and strict prepaid admission. Preserve
   financial history, agreements and pending operations.
3. Integrate Nessie recovery UI against that contract, retaining organisation
   billing ownership, translations and website documentation.
4. Verify Ledger, telephone and browser boundaries; unknown cost or unavailable
   authority must not grant a platform-funded operation.
5. Run the [manual acceptance script](../testing/paid-operation-manual.md),
   focused tests and hosted journeys at exact revisions before release.

No runtime gate, hosted journey or collected payment is claimed by this audit.

## Integration checkpoint on Minis and Maxis

The recovery is still unmerged and undeployed. Both integration worktrees retain
resolved no-commit merges so the forgotten branch ancestry can be preserved.
Verification snapshots are pushed separately for Git-based transfer to Maxis.
Do not merge or deploy these snapshot branches.

Nessie candidate `942c8d9fef08be48751566509708e2346915ee0d` is pushed on
`verify/billing-usage-gates-20261115`. The API now enforces UOA seat access on
ordinary authenticated requests; identity and billing recovery remain reachable.
The shell owns the initial dialog and persistent banner. Organisation billing
managers receive the actionable reason; other members receive a neutral notice.
Invitation failures retain the draft. The website billing guide is translated in
all 41 supported languages, and the app copy in all seven supported locales.

On Maxis, API/admin typechecks and their prerequisite tasks passed (92 tasks).
All 12 desktop/phone payment-notice cases passed: transition, renewal, held
access, empty credits, employee and team-admin privacy, dismissal, re-entry,
billing-authority outage and recovery. These use the real UI with synthetic
HTTP responses; they neither charge Stripe nor prove deployed authorization.
The region-creation journey ran next; retain its log for the exact result.
The separate current-team invitation journey could not connect because its
runner expects an existing dev server. Start that supported fixture lifecycle
before rerunning it. Root lint, website build/typecheck and worker/API focused
funding tests are still running or pending in the Maxis verification script.

UOA candidate `866d56533958e17f7b965f27afd54614843c785a` is pushed on
`verify/nessie-billing-usage-gates-20261115`. Its API lint/typecheck and focused
renewal tests pass. The preceding candidate `63a20dd7dc8ddc82de81d0aa73a148e4dd424ca3`
passed 82 unit tests and 19 PostgreSQL tests covering funded invitations,
acceptance without a second charge, removal/reinvitation, concurrent quantities,
cohort immutability, prepaid exhaustion, renewal deadlines, refunds/disputes and
paid recovery. The latest candidate additionally passes the seeded regular-default
cutover: incomplete regional catalogues roll back, approved regional terms are
published prospectively, history remains unchanged and no charge is created.
Nessie-origin delegated research now receives the originating seat and prepaid
checks even under another product name. Direct customers keep their agreements.

Still required: complete scoped checks; manually exercise the real entry points;
verify the live supported payment interfaces in Stripe TEST mode; finish the
telephony/provider-boundary audit and the acceptance script; review scheduled
explicit plan transitions and final delivery authority; integrate copy review;
then open, verify and merge the coordinated UOA and Nessie PRs in that order.
The configured Stripe test key is expired; secure replacement requests timed out.
No actual provider collection, hosted journey or production fix is claimed.

The user requested one Claude Opus copy review on the M4 Mac. The review targets
the exact Nessie copy candidate above, including employee privacy, payment
recovery wording and the translated website guide. It is a review, not authority
to alter the billing policy or to ship unverified work.

## Copy review and follow-up on Minis

Claude Opus reviewed `942c8d9fef08be48751566509708e2346915ee0d` on the M4
Mac mini. English, Czech, German, French, Spanish and Italian received a full
copy review; Polish, Slovak, Portuguese and Dutch were spot-checked. The other
32 website locales received structural checks only, not a language review.

The follow-up separates employee messages for unavailable paid features,
renewal grace and blocked access; a usable transition with funded consumables
shows no employee warning. Managers receive the actual payment reason and
state-specific deadline. Invitation recovery explains the explicit retry and
does not tell a billing manager to contact themselves. App Store notices use
the existing support link. The seven app translations and all 41 website
guides were revised; translation lint passes. Unused setup copy and the draft
process-only release note were removed. These follow-up edits still require
their own browser verification; the reviewer did not review the revised text.

On Maxis, the preceding Nessie candidate passed scoped root lint, website
typecheck/build and worker funding tests. Its API admission suite initially
failed because the isolated database had not been migrated. After applying
the existing migrations to that test database, all 15 tests passed with no
skips. This was a test setup failure, not a production database change.
