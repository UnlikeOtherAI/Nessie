# Clients SMS — Add number and cancellation evaluation

The Add number and cancellation journeys of
[the Clients SMS UI evaluation](clients-sms-ui-evaluation.md), which states the
scope, fixtures and recording rules they share. Run them with the same headless
`test:e2e:clients-sms` suite.

## Seamless Add number — 11 October 2026

The wizard decides everything it can and asks only what a person alone knows.
It is country-generic: every country's fields arrive from the regulations API
as `application.requirements`, and nothing special-cases a country.

- **Country** is a select sorted by the localized country name, with the
  one-line eligibility reason.
- **Business** is asked only when there is a choice (see J03).
- **Requirements** never show a provider requirement name or raw hint for a
  key Nessie knows (`admin/src/facades/sms/requirement-display.ts`); unknown
  keys take a label from the machine key and the provider description as help.
  Every closed value set is a choice (radios up to four, a select beyond).
  `business_identity`, `is_subassigned` and `business_registration_identifier`
  are internal and answered by the server (see the
  [provider contract](clients-sms-provider-contract.md)); the person picks
  "Registered in" beside the registration number. Fields prefill from the
  business and from the latest application of the same business in any
  country (`requirement-prefill.ts`) and stay editable; `comments` is behind
  Add a note. Every supporting-document requirement is its own slot, keyed by
  the provider's `requirement_name` as Twilio's evaluation reports it (the
  Czech regulation's register excerpt, representative's ID and authorisation
  are three slots, never one), and named for what proves it: its accepted type,
  or its types as one choice ("Government-issued ID or Passport"). Evaluation
  issues appear on the field or slot they name; any other issue is listed at
  the top of the step. A ready document of an
  accepted type is used and shown as one row (name · status · Replace), and the
  upload form appears only when nothing matches or after Replace. The only
  ready business address is used without asking. Autosave keeps one status line.
- **Review** is a compact summary, the prefilled contact email, one factual
  sentence (Twilio reviews it; the decision appears here and in Applications)
  and Submit application.
- **Pending** applications refresh from the provider once a minute while open,
  and the worker's review sweep checks every one under review every ten
  minutes whether or not anybody has it open;
  an approval inside the wizard moves on to Choose number.
- **Choose number** is a list of tick boxes, each just the number, with the
  first ticked for the person, "Show other numbers" above it on the right (the
  provider offers a different sample on every read; a spinner stands in for
  the list while it reads; ticks survive for numbers still offered, and when
  none are, the first new number is ticked), one monthly final price per
  number, "SMS is charged per message", the first matching ready address, and
  Next. The list is never re-read behind the person's back: only "Show other
  numbers", Refresh prices or a taken number read it again.
- **Name your numbers** lists each ticked number with one optional name
  (placeholder: the number; left empty, the number is its name) and the
  primary button carrying the count and total, "Add 3 numbers · GBP
  3.45/month". It buys the numbers one after another, each with its own
  idempotency key kept in the draft, so a retry replays rather than buys
  twice; a number refused on the way is named in the alert and the others'
  purchases stay. Without quotation the screen says so and offers nothing
  else; an expired or missing price offers Refresh prices first.
- **Payment** for several numbers is one payment row per number, each with
  its own Pay, and one Done once every row has settled (Phone numbers);
  a single number keeps the one payment screen and opens its page.
- **Payment** polls while shown and completes itself once paid (PAY-04).
- **After acquisition** a new number of an organisation with exactly one team
  is assigned to it through the same settings route, then Set up messaging runs
  through the routing route, with a progress line; the buttons remain only as
  retries. With several teams the number page first asks "Which team will use
  this number?". The team's number page offers its only candidate agent
  already chosen; Save is still the person's.
- **A refused action** shows one alert block at the top of the step (or
  beside the control outside the wizard): a translated sentence saying what
  happened and what to do (`smsErrorMessage`, `sms.json` `errors.<CODE>`), the
  server's code under it, scrolled into view and focused. A refusal from
  UnlikeOtherAI billing keeps UOA's own `BILLING_SMS_*` code
  (`uoaBillingRefusal`), so the sentence says why, not only that billing
  refused.
- **One press moves on.** Next, Back and Change move the wizard on the press:
  the step and application asked for are held until the address catches up
  (a router transition a busy page can hold back), and a step whose data is
  still on its way, such as a new application the directory has not read
  yet, shows a spinner instead of falling back to the first step.
- No SMS screen asks anyone to paste a command, SID, URL or key; the
  unconfigured state names server settings without inputs.
- Customer-facing copy says "the phone-number provider" and "the provider
  review", never "Twilio"; only operator-only guidance (Console settings,
  account permissions, the unconfigured server's settings and an operator's
  expired approval) names Twilio. A value list a provider description states is
  the choice and never repeats as its hint.
- **Official registers** check the registration number quietly once typing
  pauses, when the registered country has one Nessie reads (Czechia: ARES;
  United Kingdom: Companies House, with its key set). A spinner sits beside
  the number while the check runs; a match shows a green tick, fills the legal
  name and the type of business (when the application asks it) and opens the
  new-address form with the registered office and its country, all still
  editable. Without a match a new address starts in the registered country. No match, another country, an unset key or a failure show nothing
  at all: no message, no button, no retry.

| ID | Actions | Expected result |
| --- | --- | --- |
| SEAM-01 | Add number with one business, then with several | One business skips the business step and shows Applying as · Change; several show one chooser with the approved business chosen and no confirmation |
| SEAM-02 | Open a GB application for a new business | No registration authority, classification, sub-assignment or "Comments (Optional)" field; Registered in is asked; no provider hint, requirement name or "Add a new" wording |
| SEAM-03 | Open a draft whose business already holds ready evidence | Every document requirement shows its document as one row with Replace and no upload form; the selection autosaves |
| SEAM-04 | Open a country with an unknown closed field and an unknown text field | Radios (or the shared dropdown on a narrow screen) for the closed field, a machine-key label and the provider hint for the text field |
| SEAM-05 | Open Choose number, then Next | First number ticked, no name field, "Show other numbers" above the list, one monthly price and Next; then one optional name per ticked number and the priced primary button with the count, no consent checkbox and no description |
| SEAM-11 | Tick two numbers and buy them | Two purchases and two payment rows, one Done once both have settled; Done opens Phone numbers |
| SEAM-12 | Buy a number while billing's payment page is not readable yet, then reload later before it is | Right after the purchase: "Preparing secure payment…" with a spinner, no Continue to payment, and Open secure payment appears by itself; a later visit without the page says "Setup was interrupted" with Continue to payment |
| SEAM-13 | Leave the number's secure checkout by Back or cancel, or finish paying (it returns to `/?uoa_billing=recurring_addon_cancel` or `recurring_addon_success`) | Phone numbers consumes the outcome and reopens the Add number payment step for every held payment (one row each); after a cancel it is the unpaid step with Open secure payment and Cancel number request, after payment the step's poll adds the number; with nothing held, the Numbers list. Never Channels |
| SEAM-14 | Open Choose number before the organisation has a billing region (prices answer `BILLING_REGION_REQUIRED`) | The step offers the billing region choice in place of the prices (the suggested region chosen), Save asks to confirm the currency, and once set the prices appear and the purchase carries on; a purchase refused the same way shows the same choice under its alert |
| SEAM-06 | Pay on another device while the payment screen is open | Processing and confirmation appear by themselves; the number is added once and its page opens |
| SEAM-07 | Acquire with one team, then with two | One team: assigned and set up once each, automatically. Two: "Which team will use this number?" first, then automatic setup |
| SEAM-08 | Every SMS route at 390, 800 and 1280 px | No horizontal page overflow |
| SEAM-09 | Registered in Czechia, type a number the register does not know, then IČO 00006947 | Nothing beside the unknown number; for the known one a tick, the legal name "Ministerstvo financí" and the business address form showing "Letenská 525/15", "118 00" |
| SEAM-10 | Choose a number that is taken before Add number is pressed | A full-width alert at the top of the step, in view and focused: "That number has just been taken. Choose another one." with "Code: NUMBER_UNAVAILABLE"; the list is read again without it |

`admin/e2e/clients-sms/wizard.mjs` (SEAM-01 to SEAM-05, SEAM-07 for two teams, SEAM-09, SEAM-10),
`payments.mjs` (SEAM-06, SEAM-07 for one team and the preselected agent, SEAM-11, SEAM-12, SEAM-13, SEAM-14) and the
J16 loop in `run.mjs` (SEAM-08) run these in `test:e2e:clients-sms`, with the
mock's realistic GB, CZ and DE metadata in `requirements.mjs`.

## Cancel an application and start again

An application's page (Admin › Phone numbers › Applications › the application)
offers Cancel application in its header while no number holds the approval and
nothing is still running on it, and the Applications list offers the same
action in that row's "⋯" menu (`ApplicationRowMenu`), which never opens the row
(`cancelSmsApplication`,
`POST /api/sms/applications/:id/cancel`). What happens at Twilio depends on the
bundle: a draft, rejected or approved bundle is deleted (its end-user and
documents stay reusable in the same account); a bundle under review can be
neither deleted nor withdrawn, so the cancellation is Nessie's alone, the
confirmation says the review will still finish, and its later decision —
callback or refresh — is ignored. An approval that a number uses is refused
with `APPLICATION_IN_USE`. The cancelled application stays in Applications as
Cancelled, read-only, with Start a new application, which opens Add number on a
new application for the same business and country, prefilled from the
cancelled one and using its saved evidence. Only one open application per
business and country is allowed (a partial unique index ignoring cancelled
rows).

| ID | Actions | Expected result |
| --- | --- | --- |
| CANCEL-01 | Open an approved application that a number uses | No Cancel application; a forged request is refused with `APPLICATION_IN_USE` |
| CANCEL-02 | Cancel a draft or rejected application that has a provider bundle | The bundle is deleted once; the application is Cancelled |
| CANCEL-03 | Cancel an application under review | The confirmation says the review cannot be withdrawn; no provider delete; a later refresh or callback leaves it Cancelled |
| CANCEL-04 | Reload the cancelled application, then open Applications | Read-only Cancelled view without step tabs; the list shows Cancelled |
| CANCEL-05 | Start a new application | Add number opens a new application for the same business and country, prefilled, with saved evidence chosen |
| CANCEL-06 | In Applications, open a cancellable row's "⋯" and cancel | The same confirmation; the list stays open and the row shows Cancelled without a menu; an approval a number uses has no "⋯" |

CANCEL-01, -03 (UI part), -04, -05 and -06 run in `test:e2e:clients-sms`
(`admin/e2e/clients-sms/cancellation.mjs`) at 390 and 1280 px; CANCEL-01 to -03
against the actual API are in `api/test/sms-api.test.ts`.
