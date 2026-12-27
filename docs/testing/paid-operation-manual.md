# Manual acceptance: collect payment before paid work

Status: acceptance script, not a passing verification report. See the
recovery audit. Run this against an
isolated deployment of the coordinated UOA, Ledger and Nessie changes.
Hosting is outside this acceptance scope.

## Record the run

Use both a fresh test organisation and an existing test organisation created
before the billing cutover. Use test recipients and supported provider test
facilities. Record tester, UTC time, machine, browser/device, deployed revisions
of all three services, organisation/team references, mode, provider account,
effective UOA tariff/assignment, currency, tax terms and explicit exemptions.

For each case record PASS, FAIL or BLOCKED, the visible result, operation ID,
payment/invoice/reservation IDs and sanitized evidence location. Never include
keys, tokens, payment client secrets, card details or personal profiles. Keep
failed operations for recovery through supported interfaces; do not fix test
results with SQL or by deleting a stuck item.

A saved card is not a payment. An open Checkout, successful redirect, invoice
or fresh balance read is not proof of collection. Require settled funds and an
atomic reservation before prepaid dispatch. Inspect supplier evidence too:
a refusal toast alone does not prove that no cost was incurred.

## 1. Reproduce the unpaid account

1. Create an organisation through the normal sign-in/team-switcher flow. Leave
   the region unset, attach no card, buy no credits and start no subscription.
2. Open More → Admin → Credits and billing. Record the balance, region and plan.
   The incident photo showed 0 credits, region required, US$0.00/month,
   Not subscribed and usage awaiting reconciliation.
3. From People, send an invitation. Repeat from organisation member management,
   adding an existing person and any supported bulk/API invitation interface.
   Attempt acceptance using an earlier invitation too.
4. Request a Ledger-funded AI reply, a number purchase, a text, a telephone call
   and a platform-funded browser session from their normal entry points.
5. Repeat with the pre-cutover organisation.

Expected: paid actions stop before paid access or supplier dispatch, with a
doorway to existing billing setup or a direction to the billing manager.
During the original members' free trial (one week unless UOA's setting says otherwise), ordinary reading remains
reachable. After its deadline, only billing recovery and sign-out remain in the
product shell. Missing region, absent tariff
assignment, collection disabled, expired credentials or unavailable authority
must not silently permit paid work.

## 2. Billing setup and seats

1. Choose the region. Check UOA's displayed seat price, currency, taxes, initial
   amount and renewal date. Cancel setup; the unpaid tests must still refuse.
2. Try a declined payment and one requiring authentication. Paid consumables
   and new invitations remain held until collection succeeds. Existing members
   keep only their unexpired seat allowance or configured renewal grace.
3. Pay successfully. Match one initial charge to the UOA invoice/subscription.
   Reload and replay completion: no second charge.
4. Invite someone midway through the paid period. Record precisely when the
   additional-seat payment is requested and collected.

The confirmed policy is collection at invitation time, before activation.
Acceptance-only tests do not establish this. Disclose the charge and obtain
consent in the invitation action; test unaccepted, expired and cancelled
invitations against the agreed terms. During the free trial,
adding a person requires payment for everyone, not just the new person.

5. Repeat with decline, authentication, provider outage, concurrent invitations,
   double click, resend and a lost response. Expect one charge per intended
   additional seat and no unpaid admission.
6. Accept twice, remove, rejoin and add a replacement person. Check immediate
   access changes, next renewal quantity and refunds/credits against the agreed
   terms. Do not assume a removed person leaves reusable paid capacity.
7. Use supported test clocks for short months and renewal. Decline renewal,
   restore payment and recover the same invoice. The old monthly collector
   must not also bill those seats.
8. Test amounts below the provider's minimum charge. Deferred collection is
   not payment up front; a zero-total invoice does not establish funding.
9. Refund or dispute the additional-seat payment while the base subscription
   remains paid. Verify that the base receipt cannot hide the unpaid extra seat.
   Reverse the dispute and check recovery from the same payment evidence.
10. Revoke the inviter's permission before collection and during collection.
    The first case must make no charge; the second must send no invitation or
    grant membership. Restore permission and recover through the same supported
    invitation action without collecting twice.

## 3. Credits and Ledger

For the Agent Designer notice alone, `test:e2e:agent-setup --designer-credits-only`
uses a synthetic credit refusal on desktop and phone. Both people can choose
**Configure manually**. The manager sees **Go to billing** and the member sees
advice to contact their team admin. This check never opens billing.

1. With an active seat but zero credits, request paid AI through chat, an agent
   tool, a schedule, an integration trigger and a supported direct API call.
   Confirm zero supplier dispatches after refusal.
2. Cancel/decline a top-up, require authentication and delay its receipt. None
   may fund usage. Pay successfully and match money, invoice and one wallet
   credit. Duplicate delivery must not credit twice.
3. Run a bounded paid request. Inspect the hold preceding supplier dispatch,
   final debit and released remainder. Concurrent requests whose combined
   bounds exceed funds must not overspend.
4. Test unknown cost bounds, upstream timeout after dispatch, worker restart,
   delayed receipts and duplicate completion. Retain uncertain holds for
   reconciliation; timeout alone must not release money already at risk.
5. With a saved card but no reload consent, expect no automatic charge. Enable
   reload explicitly; test success, decline, authentication, concurrent triggers
   and its cap. Pending reloads are not spendable funds.
6. Remove the card after buying credits. Check the new billing-on-file rule
   explicitly; prepaid money must not silently bypass a required current setup.
   UOA owns that check, not a Nessie cache.

Repeat for supported paid text, images, speech, realtime audio, embeddings and
research. A paid seat or personal subscription does not fund unrelated tools.

## 4. Numbers, SMS and voice

1. Enter Clients → SMS and select a number. Check the UOA quote, recurring price
   and initial charge before purchase.
2. Try with no billing setup, decline, pending payment and insufficient funds.
   Verify Twilio has not allocated a number.
3. Pay and verify exactly one number, subscription and initial charge. Retry a
   lost response without buying another number.
4. Send a text without credits, then with funded coverage. Match the reservation
   and claim to the Twilio message; the hold precedes sending. Include multipart,
   batch, retry and verification-message paths.
5. Test outbound and incoming calls and transfer to a human. Each paid leg and
   AI audio usage must be funded and bounded before starting; a number
   subscription alone does not fund calls.
6. Exhaust credits during a call and incoming-message processing. Verify the
   documented stop/standing-hold behavior, without unbounded supplier spend.
7. Decline number renewal and recover the retained operation. Expect no free
   renewal, duplicate purchase or silently retained paid resource.

If a sandbox cannot establish actual allocation/charging, mark that evidence
BLOCKED. Mock responses prove ordering, not supplier collection.

## 5. Browsers and separately funded alternatives

1. Identify the Browserbase account owner. Current Nessie uses the API key of
   a connected user, team or organisation account.
2. For customer-owned accounts, confirm that key is used and Nessie does not
   also debit browser credits. AI calls while browsing may still need their
   own Ledger reservation.
3. For platform-funded browsers, repeat unpaid/insufficient-funds, decline,
   concurrent creation and lost-response cases. Require a UOA hold covering
   a bounded lifetime before supplier session creation. If no such offering
   or admission contract exists, record UNSUPPORTED; allow no paid fallback.
4. Test close, resume, abandoned tab, worker crash, TTL expiry and uncertain
   creation/release. Verify supplier-side stop and settlement; closing a panel
   alone does not stop billing.
5. At zero platform credits, test local inference and personal AI subscriptions
   under their own entitlements. Force their provider to fail: there must be
   no silent switch to an unfunded Ledger provider.

## 6. Authority, recovery and sign-off

Create a fresh organisation and migrate a pre-existing free organisation to
the regular plan. Verify the frozen existing-seat cohort has exactly the configured trial length (one week by default),
with no free consumables. Add a person during that period: all seats must be
paid before activation. Repeat at the exact expiry boundary and after a
re-login, duplicate request and team switch; none resets the trial.
Repeat for an explicit organisation plan and a team plan overriding a free
organisation plan. Schedule a free-to-paid change for a future month: its first
membership change must freeze the cohort before adding that new person, even
if nobody has opened billing since the plan became effective.

Verify an initial dialog and subsequent persistent banner below the screen
header on desktop and phone, including navigation to payment recovery. Employees must see
only a neutral contact-admin notice; authorized administrators get the cause
and permitted action. Use UOA's configured renewal grace, separately from the
free trial. After the seat deadline, test every login and direct API
entry: ordinary product access is held, but payment recovery/sign-out work.

Repeat representative cases as an ordinary member, revoked manager and a user
switching teams/organisations. One organisation must not fund another. Shared
organisation funds still require selected-team authorization and attribution.
Test explicit free seats separately from explicit free usage.

Interrupt the collector before/after payment, delay the webhook and retry from
the original UI. Recover the retained operation without duplicate charges,
invoices, credits or resource creation. Exercise browser and phone recovery;
preserve the draft and never automatically replay paid work after Checkout.

Sign off only when every applicable case passes at the recorded deployed
revisions. List BLOCKED and UNSUPPORTED cases. Old branch reports, unit tests
and a visible card in Stripe do not replace this run.
