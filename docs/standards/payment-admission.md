# Payment before access and supplier cost

Required policy confirmed on 15 November 2026. This specification is not a
claim that the gates are deployed; [delivery evidence](../plans/2026-11-15-billing-recovery.md)
tracks implementation and verification.

## Default and authority

The regular paid plan is the default for new organisations and existing
organisations without an explicit agreement. Missing configuration, no selected
region, a zero displayed price, sandbox mode and unavailable billing authority
are not free entitlements. Free seats and free usage are separate explicit
UOA assignments. Preserve deliberate agreements and immutable financial history;
do not silently charge past use or manufacture consent during cutover.

UOA owns billing, human membership, invitations, the transition cohort and
commercial deadlines. Nessie renders its current decisions. It must not store
a second server-side card, balance, customer, subscription or membership record.

## Seats and free-to-paid transitions

When an organisation moves from free to paid, the people already included get
14 days of free seats. UOA freezes the eligible people and the start/end at
that transition. This is free seat access, not free consumables and not a pool
of three seats. Re-login, retries and another team must not reset the deadline
or add someone to the original cohort. Paid-to-paid changes do not implicitly
award another free period.

Apply the same rules to a new organisation, with its initial included people
(normally its creator). Require the regular plan and visible billing setup;
the seat transition does not make the organisation a free-usage account.

Adding anyone during the transition ends the free-seat period: disclose and
collect payment for all current seats plus the intended addition before the
invitation becomes usable. Payment is requested when sending the invitation,
not deferred until acceptance. The additional seat on an already paid plan is
collected immediately under its agreed terms. Duplicate clicks, resends,
acceptance and callbacks must not charge twice. An unpaid invitation remains
held and recoverable; it must not grant membership through another entry point.

The period and charge cover future access from paid activation, not retrospective
charges for the free days. A subscription update or invoice marked paid with
the amount carried forward is not proof of money collected. Small amounts need
funded coverage too. Removal, cancellation and expiry retain the agreed
no-refund treatment unless the actual customer agreement says otherwise.

## Consumables

Anything for which we incur supplier cost requires payment up front and a
bounded atomic reservation before dispatch. This includes Ledger-funded models,
paid research, images/audio/embeddings, telephone numbers, SMS, voice legs and
platform-funded browsers. Running out of credits disables only the affected
paid capabilities, regardless of seat trial or renewal grace.

No grace, uncollected PAYG fallback, speculative supplier call or pending top-up
may substitute for funded coverage. Check at the server dispatch boundary for
human, agent, scheduled, integration and direct API paths. Unknown cost or
unavailable authority refuses new work; uncertain dispatched work retains its
hold until reconciliation. Concurrent work must not overspend.

Local models and customer-owned subscriptions/browser accounts do not consume
our funds and retain their separate entitlements. Their failure must not silently
switch to an unfunded platform provider. Do not double bill an external account.

## Recovery and privacy

Use the existing Credits and billing surface, with a doorway from the affected
invitation or paid action. Show the billing problem in an initial dialog and
retain a banner below the screen bar afterward. The server gate remains in
force if either notice is dismissed. Preserve drafts; returning from payment
refreshes authoritative status without automatically repeating the paid action.

Ordinary employees receive a neutral notice such as "There is a problem with
your organisation's access. Please contact your administrator." Never disclose
a declined card, arrears, balance or financial details to them.

An AI or other paid request refused for empty credits shows one message to
everyone, decided by the owner on 15 November 2026: the organisation has run
out of tokens and needs a top-up. Only organisation owners and admins (UOA's
`organisation_manager` billing access) also get a button to Credits and
billing, because only they can top up there. Everyone else, team-only admins
included, reads one more line asking them to contact their team admin, with no
billing link: for them it would be dead. `BillingRecoveryNotice` is that one
message wherever a credit refusal appears (the Designer, agent chats, the
embedded helper); a refused SMS keeps its own wording and request button.
The Designer answers on an already-open event stream, so it logs its failures
(`designer_chat_failed`, `designer_chat_empty_answer`; an empty balance is a
`designer_chat_credits_exhausted` warning) for Sentry to see them.

Organisation administrators receive the actionable cause and permitted recovery:
expired card, payment requiring attention, missing setup or exhausted credits.
Team administrators receive only the action/status UOA authorizes for that team;
being a team admin does not expose the organisation's financial records or grant
payment authority. If another administrator must act, say so plainly.

Keep the existing agreed seat-renewal recovery period, with UOA's exact deadline;
do not substitute the new 14-day transition for every failed renewal. The retained
commercial-policy candidate specifies 24 weekday hours for seat failures and
seven calendar days with warnings for number renewals; these are historical
candidate terms, not proof of deployed configuration. After the applicable seat
deadline, require payment on every login before ordinary product access, while
keeping billing recovery and sign-out reachable. Do not delete customer content.

Verify these cases for both existing and new accounts through the
[manual acceptance script](../testing/paid-operation-manual.md). UI and mocked
payment tests alone do not establish provider collection or enforcement.

## Admission contract and focused checks

UOA's `POST /billing/v1/organisation/access` requires the customer-lifecycle key
and the exact endpoint audience with the original human assurance. Its version-1
response binds the product, organisation, team and subject, current seat access,
recovery deadline and whether spendable credits remain. Only current organisation
billing managers receive a payment reason. The selected team grants no financial
authority. This read never charges a card or reserves credit.

Nessie reads that projection at `/api/billing/access`; its API admission hook
checks ordinary authenticated requests, including delegated human credentials.
The shell owns the dialog and the banner below the screen bar. Credits and
billing is their recovery destination. The shell keeps only that recovery page
and sign-out reachable while ordinary access is held. Identity and organisation
API routes remain reachable for recovery and switching to another organisation;
invitation and supplier boundaries retain their own payment checks. Local
installations without UOA retain their existing local authority.

Members without billing rights see no seat-transition notice while their access
and consumables are available. Empty credits, a coming access deadline and a
current access hold have distinct neutral notices. Payment reasons and financial
instructions appear only for organisation billing managers. App Store surfaces
reuse the support doorway instead of adding purchase controls.

A provider's active subscription status alone cannot establish payment. UOA
records collected, bound invoice periods and checks retained cash after refunds
and disputes. Failed renewals retain the first failure and fixed recovery
deadline; a delayed failure cannot undo an already collected invoice. Initial
paid coverage must be recorded before activation queues invitations received
during Checkout. A funded invitation is delivered on the user's retry; the
payment callback does not send an invitation email by itself.

Run `pnpm exec turbo run test:billing-admission --filter=@nessie/api` with
`DATABASE_URL` exported, plus `test:billing-funding` for the worker. The browser
commands are `@nessie/admin test:e2e:billing-payment-gate`,
`test:e2e:billing-region-creation` and the member-management invitation journey.
The payment-gate journey covers desktop and phone: original-member allowance,
renewal warning, expired recovery, empty credits, employee privacy, reopening,
billing-authority outage and payment recovery. Mocked browser results must stay
separate from actual Stripe collection evidence.

Research delegated to another product retains Nessie as its verified billing
origin. Both reservation transactions validate that origin against the live job
grant, apply Nessie's seat gate and require prepaid child usage (or an explicit
usage subsidy). Direct customers of the other product retain their agreements.
The originating product cannot be omitted or relabelled to avoid admission.

The local `@nessie/admin test:e2e:credit-notice` journey checks the shared
out-of-tokens notice for organisation admins, team-only admins and members at
desktop and phone widths using synthetic billing authority.
Run `test:credit-notice --filter=@nessie/api` through Turbo with `DATABASE_URL`
exported for Designer credit-refusal classification and sanitized failure reporting.
