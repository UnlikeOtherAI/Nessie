# Receivables and supplier bill UI verification, 27 November 2026

Base revision `298ee350ec` plus the fixes on `t3/finance-ui-e2e-verification`.

## Environment

- The [PostgreSQL journey companion](finance-postgres-journey.md) on Maxis:
  real Finance and ticket routes, PostgreSQL 16.15, filesystem originals, a
  synthetic CRM adapter and signed-in superadmin, and a loopback SMTP sink. No
  mail left the machine.
- Dedicated ports: database 56721, API 56722, admin 56723.
- Browser: an own Kelpie embedding host and memory-only partition on dictator,
  1280×800 and 390×844. Single actions used Kelpie click and fill. Multi-step
  forms used the same DOM events injected in the page, because slow requests
  made one-call-per-action impractical.
- Maxis ran at up to 100% CPU from parallel work. Native requests took 3 to
  95 seconds.

**Test-only overrides.** From the first invoice review attempt onward, the
browser's 30-second read lease was raised to 600 seconds, and from preparation
to issuance the review answer window was raised from 30 to 300 seconds. Both
were local edits, never committed. Issuer, client, draft and evidence results
ran without them.

## Manual coverage

| Surface | Flow and viewport | Observed |
| --- | --- | --- |
| Finance home | Desktop | Native summary, empty balances and schedule, doorways. |
| Issuer | Desktop: save, invalid values, series | Incomplete details save by design. Bad currency and date mark their fields. Duplicate prefix `J/` refuses and recovers in three steps. Series `K/` from 100 created. |
| Clients | Desktop: search, pages, people, context | Results, page 2, exact client page and its filtered invoices. |
| Client creation | Draft and settlement pickers | **Blocked.** The form reports CRM fields could not be loaded: the fixture has no CRM write route. |
| Drafts | Desktop: inventory, resume, lines | Line validation holds the save. Server totals 122.50, 24.50 and 147.00 matched. A save interrupted by a development reload recovered with Check status then Retry, committing once. |
| Draft evidence | Desktop: preview, search, link, remove | Worked after the picker fix. |
| Invoice review and preparation | Desktop | Missing UK tax-point date refuses without naming the field. `J/1` reserved after correction. Outcome check recovered a late answer. |
| PDF and delivery | Desktop | Downloaded PDF matched the stored SHA-256. The captured email went from the team mailbox to the recipient with that exact attachment. Acceptance was recorded as evidence. |
| Issuance | Desktop | Two finalise attempts did not commit, the second with 503 after 94 s, and the page offered recovery. The third issued `J/1`. |
| Disputes | Desktop | Over-line amount refused. £12 recorded, then resolved. |
| Received money | Desktop | £35 recorded with a statement reference and listed. |
| Allocation | Desktop and phone | £40 against £35 exposed the blocking defect below. £35 allocated, fully reversed on phone, allocated again. Invoice outstanding £85. |
| Supplier bills | Phone | Account, supplier and bill created. Three-decimal amount refused. £70 against £60 refused. £25 part payment, its reversal and a £5 credit. Outstanding £55. |
| Lists and filters | Phone | Invoices, client-filtered invoices, preparations (`J/1` Issued), empty credits, invalid client filter. No horizontal overflow at 390 px on the receipt and invoice pages. |

## Not exercised

Credit review, preparation, delivery, finalisation and allocation; refunds;
first-time issuer setup on an unconfigured ledger; new draft creation and draft
deletion; the Czech responsibility path; uploading a legal statement file;
supplier bill source receipts and payable pagination. Repository Playwright
journeys were not run.

## Fixed on this branch

| Defect | Evidence |
| --- | --- |
| Each 25-second read renewal unmounted the issuer form and draft editor and dropped the cursor. | Measured blanks of 1 to 3 s before. After, 80 s with three renewals and focus kept. A request slower than 5 s still leaves a gap. |
| A review answered after 30 s left "Checking…" forever. | Reproduced with a 31 s answer; the fixed message appeared. |
| The evidence ticket picker opened with "Could not load tickets." | Server returned 400 for the empty search. |
| The receipt list still said nothing was recorded after a record. | Reproduced. The fix has no live re-check: the next record attempt did not load on the saturated host. |
| **Critical.** A refused allocation stayed "outcome not known" and blocked every settlement action in the ledger. | 409 `CAPACITY_EXCEEDED` reproduced. With the fix, the stuck attempt released through Check and Retry. |

## Native context follow-up

The hands-on review recorded about 1,900 database transactions and reads of
3–40 seconds. At `298ee350ec`, discovery prepared and rechecked authority
separately for each action. Revision `24f33abf13` batched the policy lookup.
The context response gates native screens and form review. A separate Maxis
run on the batched baseline and this follow-up sent four signed requests each to the
`GET /api/finance/native/context` route on an exclusive synthetic PostgreSQL
database over loopback. PostgreSQL counters showed 52–86 transactions per
request on the batched baseline and 40–48 after this follow-up.
Median elapsed time was 1,090 ms before and 784 ms after. Both runs returned
all 14 grants and used two signed UOA requests per measurement.

Discovery now uses one Finance admission on entry and two database transactions,
one for the source and one for delivery. The signed route regression revokes
policy and original session custody between those transactions and checks that
the response withholds the affected grants or the full ledger as appropriate.

## Found and not fixed

- A rules refusal does not say which fact failed.
- By code reading only: an expired source check at preparation reports as facts
  that cannot be used, and each read renewal clears a reviewed summary.
- A duplicate series prefix says the saved version changed.
- The received money form keeps its values after recording, and the review shows
  a statement reference twice.
- Draft saves use the 5-second default transaction limit; one failed at 5.2 s on
  the loaded host.
- Supplier bills, sent to the payable owner: over-payment says the record
  changed, and the button opening a new bill reads "Save bill".

Agent control for these operations is planned in
[receivables agent control](finance-receivables-agent-control.md).
