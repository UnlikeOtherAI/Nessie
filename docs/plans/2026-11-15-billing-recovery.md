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

The recovery has not reached main or production. Integration commits preserve
the forgotten branches' ancestry in the dedicated Nessie and UOA worktrees.
Verification snapshots are pushed for Git-based transfer to Maxis; they are
not release branches. Tested Nessie source is at `6e694ddf215b78cdc663045bb4279e714e1a0f63`
on `verify/billing-usage-gates-20261115`; UOA is at
`a42495a585fab815440331a080966926cda764ce` on
`verify/nessie-billing-usage-gates-20261115`.
UOA's pushed integration commit is `ba1d93710c90fefb011aabb3b15355c1a4c2e78d`
on `fix/nessie-billing-usage-gates`; its tree matches that tested snapshot.

Nessie checks UOA seat access on ordinary authenticated API requests and owns
the recovery dialog and banner. On mobile web the banner follows the current
shared screen header; retained routes do not duplicate it. Billing and sign-out
remain reachable during a seat hold. Members receive neutral, state-specific
messages; organisation billing managers receive the actual cause and recovery
action. Invitation drafts survive refused payment. App Store builds retain the
existing support doorway. Copy is translated in seven app and 41 website locales.

UOA captures the original cohort when an organisation or team moves from free
to paid. Scheduled changes freeze it before the first subsequent membership
write; later logins cannot restart the 14 days. Inviting an additional person
requires payment for all seats during that allowance. Delivery checks the
inviter's current authority before collection and again before issuing a token
or sending mail. A paid base invoice cannot hide a refunded or disputed extra
seat: all current seat receipts must retain their collected cash. Carry-forward
invoices do not prove payment until a later collected receipt covers them.

### Verification evidence

All compilation, lint and automated suites below ran on Maxis. Browser use was
driven from Minis against the Maxis candidate. Native source did not change;
no native package was built or installed.

- Nessie: scoped root lint, API/admin/web typechecks, worker funding tests and
  15 PostgreSQL API admission tests passed in the earlier candidate. The API
  database suite ran after migrating the isolated test database, with no skips.
- The final admin source passed lint/typecheck, all 24 desktop/phone payment
  gate journeys and the navigation surface gate with seven regression checks.
  Final root lint and the production admin build passed; the entry and initial
  load remain within their raw/gzip size budgets.
  The earlier four region-creation cases and current/other-team invitation
  journeys also passed at desktop and phone widths.
- Website candidate `61054ec1a6` passed translation lint and built all 2,255
  pages in 41 locales. English, German and Serbian billing guides were opened
  from the actual static artifacts, including the language-picker doorway.
  Serbian uses the site's Latin script. A directory-index server reproduced
  production routing; Vite preview alone served the wrong fallback document
  for translated directory URLs.
- UOA runtime candidate `86c1636ca2` passed API lint/typecheck, 75 focused
  unit tests and eight PostgreSQL cases across anniversary payments, new and
  scheduled transitions, usage admission and seeded default cutover. Four
  explicitly skipped GET-route parameter cases are separate from DB coverage.
  The additional seat-access unit file passed all 11 tests.
- Nine further PostgreSQL cases passed for seat admission, schema authority,
  commercial cutoffs and Stripe activation. All 12 exception cases passed at
  `a42495a585`: future exceptions do not waive current regular-plan payment;
  effective zero-seat-price agreements permit invitations, including when
  usage remains prepaid. Paid-seat agreements still hold the invitation when
  usage is free. The older test's pre-cutover bypass expectation was removed.
- UOA's final API typecheck/build passed. Its recovered operator form passed
  admin lint/build, four schema tests and two desktop/phone journeys. Manual
  browser use reached Products & invoices → Fixture product → Tariff version,
  selected Free AI usage with a EUR 2.99 monthly seat price, and submitted the
  expected separate usage and seat terms to the synthetic HTTP boundary. The
  dialog closed after success, with no unexpected requests or phone overflow.

Manual browser checks used the real admin with synthetic HTTP responses at
1280×900 and 390×844: manager transition and expired-card notices, employee
privacy, dismissal, login re-entry, direct-route blocking, authority outage and
recovery, and the billing doorway. The final phone banner began exactly below
the header at 69 CSS pixels, with one anchor and no horizontal overflow; resizing
to desktop kept one banner beneath the shell bar. These checks made no payment
and sent no invitation mail. A simulated payment failure did not mark access paid.

The provider-boundary audit traced number acquisition through UOA's collected
subscription evidence, SMS through reserve/claim before sending (including
private verification messages), and voice through bounded reservations before
answering or dispatching. Inbound SMS has a prepaid standing hold and retains
uncovered evidence for reconciliation. Actual inbound supplier liability and
stop behaviour still require provider acceptance evidence; a mocked refusal
does not prove there was no charge. Browserbase resolves only a connected
user/team/organisation key. No platform-funded Browserbase offering or paid
fallback was found, so that acceptance case remains UNSUPPORTED.

### Claude Opus copy review

Claude Opus reviewed `942c8d9fef08be48751566509708e2346915ee0d` read-only on
dictator, the M4 Mac mini, using Unslop. English, Czech, German, French, Spanish
and Italian received a full copy review; Polish, Slovak, Portuguese and Dutch
were spot-checked. The other 32 website locales received structural checks only.
The follow-up fixed misleading employee access messages, vague deadlines,
missing manager payment reasons, invitation retry wording and inconsistent
role/action labels. It removed unused setup strings and the draft release note
about internal process. The reviewer did not review the revised text; automated
translation checks do not establish linguistic review of every locale.

### Remaining release blockers

The configured Stripe TEST key returned `api_key_expired`; two secure
replacement requests timed out. No provider collection, hosted sign-in/mail/
webhook journey or production fix is claimed. The reported organisation still
cannot be identified from the photo or approximate name.

Complete the [manual acceptance script](../testing/paid-operation-manual.md)
against coordinated candidate revisions with working provider test access,
including decline/authentication, all-seat collection, refunds, retained retries,
number acquisition, SMS and voice liability/stop cases. Finish required release
checks, then open and merge green UOA
and Nessie PRs in that order. Preserve the unfinished worktrees and branches
until those checks are complete. Production financial state remains unchanged.

## Notices and outage behaviour revised on 16 November 2026

The owner reported two states from the iPhone app: a four-paragraph "14 days of
free seats" dialog with a support email in place of a billing button, and
"Access check failed" over a blank page with no route to billing. He ruled that
the free trial is one week, that every period is a UOA billing setting, and
that only paid consumables stop the moment credits run out.

Nessie now shows one reminder below the screen bar while access continues and
one hold page once it is held, never a dialog; a failed read of UOA's access
projection pauses nothing; and App Store apps open Credits and billing. The
rules are in [payment admission](../standards/payment-admission.md). UOA holds
the trial length and renewal grace as operator settings (UOA pull request 159),
with one week as the trial default.

Verified on Maxis at Nessie `486a16bab8`: typecheck and lint for admin, API and
web, root lint, translations, navigation surfaces, the admin unit suite, the
API access-hook test, and the payment-gate journey (12 states at 1280 and 390
px, 24 of 24). Not verified: the installed iPhone app, hosted UOA, and provider
collection, which remain as listed above. `test:e2e:app-store-purchases` fails
on `main` independently: it expects a "Manage credits" label that no longer
exists.
