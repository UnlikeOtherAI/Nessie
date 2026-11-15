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

Nessie documentation commits `bdf36b3a77` and `8343e344d8` are pushed on
`t3/billing-usage-gates`. The recovered UI is being ported onto the current
organisation overview; retired team-statement fixtures and duplicated controls
are not reintroduced. Non-manager invitation refusals use a neutral notice.
The new-organisation setup dialog uses the current organisation action context.
Its appearance is not a global login enforcement gate.

UOA verification candidate `a6e81b6ec065309fdb909dc045cbf854183a871f` is pushed
on `verify/nessie-billing-usage-gates-20261115`. On Maxis its API lint/typecheck,
41 focused unit tests and 19 PostgreSQL tests passed. The latter include the
real reservation service refusing the historical uncollected default and PAYG
replay, refusing nonregular default writes, insufficient-credit refusal,
funded reservation, and the recovered seat collector. An earlier run separately
passed 12 explicit seat/usage exception cases. The recovered seat fixture was
updated to use the current organisation financial context and captured payment
receipts. No live provider was called by these tests.

The collector now verifies cash evidence before completing an addition and
recovers a minimum-charge carry only after its exact balance is collected.
UOA service/default mutations reject new nonregular Nessie defaults. These
checks have not changed hosted tariffs or granted the new 14-day transition.
Invitation issuance, all-seat collection on transition exit, expired-renewal
login enforcement, global dialog/banner and full paid-provider verification
remain outstanding. Do not mark the full manual script passed.
