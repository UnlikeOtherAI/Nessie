# Payment before access and supplier cost

Required policy confirmed on 15 November 2026 and revised by the owner on
16 November 2026: the free trial is one week, every period is a UOA billing
setting, and only paid consumables stop immediately. This specification is not a
claim that the gates are deployed.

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

A new organisation gets a free trial of one week for its creator: one person,
free to sign in and try Nessie. An organisation that existed before 16 November
2026, or one moving from free to paid, gets the same week for the people already
in it. UOA freezes the eligible people and the start/end at that transition.
This is free seat access, not free consumables and not a pool of seats.
Re-login, retries and another team must not reset the deadline or add someone
to the original cohort. Paid-to-paid changes do not implicitly award another
free period. After the trial, only billing recovery and sign-out remain until
the seats are paid.

The trial length and the seat-renewal grace are UOA billing settings, edited by
a UOA operator and read by UOA when a period starts. Nessie holds neither
number: it renders the deadline UOA returns, so its copy names a date and never
a length. Require the regular plan and visible billing setup; the trial does
not make the organisation a free-usage account.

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

Funding admission is the only credit stop. Optional caps a person sets on top
of it (per run, an agent's default, per message, and team, organisation or
project credit budgets) are advice to the run and never hold, refuse or stop
paid work; see [customer billing](customer-billing.md), "Credit budgets never
stop work". An organisation with no paid credits is refused whatever caps
exist.

Local models and customer-owned subscriptions/browser accounts do not consume
our funds and retain their separate entitlements. Their failure must not silently
switch to an unfunded platform provider. Do not double bill an external account.

## Recovery and privacy

Use the existing Credits and billing surface, with a doorway from the affected
invitation or paid action. Every notice names one state and, for a billing
manager, carries the one action that resolves it; nothing opens a dialog.

- **While access continues** (free trial, a failed renewal inside its grace,
  empty credits), the active reminder sits in Alerts, reachable from the bell
  and account menu. An active reminder keeps the Alerts indicator visible when
  the inbox has no unread rows. A billing manager can dismiss the trial and
  empty-credits reminders. The trial reminder returns the next day, the credits
  one the next time credits run out. A manager's payment deadline stays active
  until the payment state changes.
- **Once access is held** the page itself is replaced by the reason and the way
  back: a billing manager's button to Credits and billing, a member's Check
  again, and Sign out for both. Credits and billing keeps its own content with
  the reminder above it.
- **When the access check itself fails** nothing is shown and nothing is paused
  (see [the admission contract](#admission-contract-and-focused-checks)).

The server gate remains in force whatever is dismissed. Preserve drafts;
returning from payment refreshes authoritative status without automatically
repeating the paid action.

Ordinary employees see no notice during the free trial. A coming deadline and
held access ask them to tell an organisation admin, in neutral words. Never
disclose a declined card, arrears, balance or financial details to them. Empty
credits are the stated exception below.

An AI or other paid request refused for empty credits shows one message to
everyone, as decided by the owner on 15 November 2026. It says the organisation
has run out of tokens and a billing manager needs to add credits. Only
organisation owners and admins (UOA's `organisation_manager` billing access)
get a link to Credits and billing where purchases are available. The iOS and
Mac App Store versions offer those managers Contact support instead. Everyone
else, team-only admins included, reads one more line asking them to contact
their team admin, with no billing link. `BillingRecoveryNotice` is that one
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
do not substitute the free trial for every failed renewal. The retained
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

Nessie reads that projection at `/api/v1/billing-platform/billing/access`; its API admission hook
checks ordinary authenticated requests, including single-team delegated human credentials.
Multi-team and `allTeams` MCP credentials can target teams outside their home organisation, so
the hook does not block them on the home organisation; instead, `mcp-endpoint.ts` enforces the
same shared per-app gate against each admitted target team's organisation (returning HTTP 402 on
a fixed team URL `/mcp/teams/:teamId` and a structured `BILLING_ACCESS_REQUIRED` tool error per
call on `/mcp` and `/mcp/chatgpt`).
The shell owns the live reminder state and the page that replaces the work
during a hold. `BillingAccessAlert` renders the live reminder in the Alerts page
and bell, and `facades/billing/access-view.ts` maps UOA's answer to a title, body
and optional action. When a durable billing notification repeats information
in the current reminder, Alerts shows the current wording once. Its durable
record keeps its own read state.
Credits and billing is their recovery destination. The shell keeps only that
recovery page and sign-out reachable while ordinary access is held. Identity and
organisation API routes remain reachable for recovery and switching to another
organisation; invitation and supplier boundaries retain their own payment
checks. Read-only shell bootstrap routes (`GET /api/hosts/team`, `/api/hosts/address`,
`/api/v1/identity/teams` and `/api/v1/identity/themes`) declare `billingRecovery: true` so a cold team
address and appearance can resolve before the hold page mounts. Presence heartbeats
(`presenceOnly: true`: `/api/v1/identity/presence/heartbeat`, `/api/v1/identity/push-surfaces/heartbeat`)
record only that the person is here; they are not paused work and make no UOA
billing read. The browser can
also POST to `/api/auth/tenant-handoff` to carry its existing session from shared
sign-in to the team's address. The handoff verifies the bearer, refresh cookie
and live access to the target. A denied asynchronous pre-handler returns its
reply, so no route handler can run after the refusal. Local installations without UOA retain
their existing local authority.

Invitation create and resend both translate UOA's `402 BILLING_SEAT_PAYMENT_REQUIRED`
into the shared seat-payment notice. The pending-invitation dialog stays open;
organisation billing managers can open Credits and billing, while other viewers
receive the neutral administrator instruction. Payment never retries a send.

**The hook reuses an allowed answer, never a hold.** Every authenticated request
passes the hook, so asking UOA each time made one UOA round trip (about 0.4 to
0.7 s in production) the floor of every request, and a page's parallel requests
one UOA transaction each. Each API instance therefore keeps UOA's *allowed*
answer for the exact subject, credential epoch and custody reference it was
read for, until the earlier of the projection's own 30-second freshness (the
same bound `getUoaBillingAccess` enforces on `generated_at`) and any deadline
it names. Concurrent reads of one subject share one call; a UOA revocation
signal (`invalidateUoaLiveCaches`) drops every entry. A held answer is never
reused, so the next request after payment asks again. An organisation UOA has
just held can keep working for at most 30 seconds on an instance that read it
as allowed; seat deadlines are measured in hours, and a failed read already
lets work continue. `/api/v1/billing-platform/billing/access` itself always reads afresh
(`api/src/services/billing-access-reuse.ts`).

**The shell does not withhold the page while the answer is on its way.** The
page's own reads start beside `/api/v1/billing-platform/billing/access`; the API refuses them with
402 while access is held, and the hold page replaces the work as soon as UOA's
answer says held.

**Only UOA's answer holds access.** A read of the projection that fails (UOA
unreachable, an expired assurance, an invalid response) is not that answer: the
API hook logs the failure and lets the request continue, and the shell keeps its
last answer and pauses nothing. An outage of the billing authority must never
lock an organisation out of its own work. This does not loosen paid work: every
funded dispatch still reserves through UOA, which refuses when it cannot answer.

Members without billing rights see no trial reminder while their access and
consumables are available. Empty credits, a coming access deadline and a current
access hold have distinct notices. Payment reasons and financial instructions
appear only for organisation billing managers. An App Store app takes no
payment: its manager notice says so in one sentence and its button opens Credits
and billing to view the plan, never a purchase control.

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
The payment-gate journey covers desktop and phone: the free trial, a failed
renewal, empty credits, held access and its recovery, the App Store app,
employee privacy, dismissal, and a billing-authority outage that pauses nothing.
`admin/test/billing-access-view.test.ts` covers the state mapping. Mocked browser results must stay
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

Member mutations preserve HTTP 402 as `MEMBER_BILLING_REQUIRED` even when UOA's
production error body omits its detailed code. A known seat-payment code keeps
its specific recovery. Other 402 responses open the shared billing recovery
notice without asserting a debt, missing card or trial state; only the billing
surface reads those details. Non-managers retain the neutral administrator
notice. Test both the generic production body and billing-setup refusal through
the actual roster HTTP boundary, including organisation Resend.
