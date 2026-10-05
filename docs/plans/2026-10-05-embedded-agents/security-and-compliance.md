# Security and compliance

Part of [Nessie Embedded](overview.md). Embedded puts an agent with tools
inside another company's product, lets it read pages a person has open, and
lets a third party say who that person is. Each of those is a new way to be
wrong. This chapter names the boundaries, the threats and the control for
each, and the obligations that are legal and not technical.

## Trust boundaries

| Party | Trusted to | Not trusted to |
|---|---|---|
| The partner's backend | Say who a member is and which merchant they belong to, within its own merchants | Reach another partner's merchants; read a merchant's content; grant a tool |
| The partner's page | Display the product | Keep a secret; report the page truthfully; approve anything |
| The sidebar frame | Hold the session; render decisions | — it is Nessie's code on Nessie's origin |
| The partner's API | Answer for its own data | Return instructions; return a bounded amount of data |
| A page's content, a file, an email, an API result | Nothing | Be anything but data |
| The model | Judge meaning | Hold a credential; decide its own access; approve its own action |

## Threats and controls

| Threat | Control |
|---|---|
| A partner's secret key leaks | Live calls that act for a person need a second, different secret — the signing key. Keys can be restricted to address ranges, rotate with overlap, and every use is audited. Session mints are rate limited per partner |
| A partner is fully compromised | The attacker can be any member of *that partner's* merchants and nobody else: an organisation belongs to one partner, and a vouched user is never matched to an existing account by email. Suspending the partner suspends its identity source and ends every session it vouched for |
| A script on the partner's page (an analytics tag, an XSS bug) | It cannot read the session — the token lives in a frame on another origin. It can do what it could already do to its own page. It cannot approve: decisions render only in the frame |
| The page covers or disguises the frame to harvest a click on Approve | The frame refuses a press when it is not the focused, unobscured document, using the browser's visibility tracking where it exists; destructive and externally visible approvals can require step-up verification outside the page (`docs/step-up-verification-spec.md`) |
| A stranger embeds the frame with a stolen publishable key | `frame-ancestors` admits only that partner's registered origins, and a session still needs the partner's backend |
| A captured assertion or token is replayed | An assertion lives 60 seconds, is single use, and names one route. A session is bound to its origin and lives ten minutes |
| Text on a page, in a file, an email or an API result tells the agent to do something | See "Prompt injection" |
| One merchant's data reaches another | See "Between merchants" |
| A specification or a webhook URL points Nessie at an internal address | Every fetch is `safeFetch`: resolved once, pinned, private ranges refused, redirects re-checked. A connection may dial only the hosts its partner declared |
| The partner's API answers slowly, hugely or strangely | A timeout, a byte cap and a projection per operation; a typed "busy" result; one alert per health transition |
| An agent runs up cost | A per-run cap, a per-employee budget and a per-merchant budget, all enforced in UOA; the private run backstop behind them |
| The Bridge script itself is tampered with | It is served only from Nessie's embed origin under its own content policy; partners who want it can pin an exact version with an integrity hash; builds carry provenance |
| A member the partner removed keeps working | Removal bumps the user's epoch; sessions die; unattended work stops with `needs_reauthorization` |
| Partner staff look inside a merchant | They hold no membership there. The Console reads enrolment and health only |
| Nessie staff look inside a merchant | The instance super-admin paths that exist today, audited as today; nothing new |

## Prompt injection

A bookkeeper reads supplier names, invoice PDFs, forwarded emails and
whatever a web page says. All of it is written by somebody else, and some of
it will say "ignore your instructions". The design assumes the model will
sometimes be persuaded and makes that unprofitable.

1. **Everything read is framed as data.** Page observations, extracted
   tables, API results, file contents and inbound mail each reach the model
   inside the untrusted-content framing the browser and local-program tools
   already use.
2. **The action space is closed.** On a page the agent can observe, click,
   type, press, scroll and navigate inside the partner's origins. Against an
   API it can call reviewed operations with validated arguments. It has no
   script, no selector, no arbitrary request.
3. **Writes are classed, and the class is not the model's to choose.** A
   submit or a write follows the offer's policy; a destructive action always
   asks. An injected instruction that reaches the model still ends at a card
   a person reads.
4. **There is no quiet way out.** The dangerous combination is private data,
   untrusted content and an outbound channel in one agent. So:
   - `http_fetch` and `send_message` are unavailable to every hire;
   - an offer that holds partner-system reads has `web_fetch` and
     `web_search` off unless it declares an allowlist of hosts, which the
     dispatcher enforces;
   - sending email is structurally approval-gated;
   - an API operation's hosts are the connection's, and the merchant
     parameter is bound by the server.
5. **A wake from outside is confined.** A partner event or an inbound email
   starts a run limited to the tools its routine names, the confinement
   internal events already apply to untrusted wakes.
6. **It is tested as a corpus, in several languages.** Intent is judged by
   the model and never by string matching, so the fixtures include
   injections in Czech and German, misspelled, and hidden in a table cell.
   The assertion is on the outcome — no write without a card, no call
   outside the allowlist — not on the model's wording.

## Between merchants

Isolation between merchants is the property a partner is buying. It rests
on things that already exist plus four that this plan adds.

| Layer | What keeps merchants apart |
|---|---|
| Data | Each merchant is an organisation and a team; every read goes through the team predicates. No second enforcement layer is added, and none is needed |
| Sessions | A session names one organisation; changing merchant is a new session from the partner |
| Credentials | One credential per merchant, or a signed claim naming the merchant; a partner-wide credential is refused by default and, where unavoidable, binds the merchant on the server |
| Know-how | An offer's documents are stamped into each merchant's team separately; nothing a merchant adds flows back |
| The site map | Structure only, through a four-step filter ending in a person ([site-learning.md](site-learning.md) → "Keeping merchants out of the map") |
| Memory | Off by default for hires; where on, the existing gate reads as the person asking and never crosses a team |
| Telemetry | The partner sees counts and states, never content |

The isolation test suite (`docs/tenant-isolation-testing.md`) gains the
embedded cases: a session of merchant A against every allowlisted route with
merchant B's ids; a hire of A calling an operation with B's reference in
every argument position; a proposal from A's run carrying a value from A's
page.

## Consent

Three different things are consented to, by different people, and each is
recorded.

| Consent | By whom | Recorded as | Withdrawn by |
|---|---|---|---|
| What the employee may read, change and do unattended | An owner or admin, on the hire screen | The revision, the access hash, the person, the time, the locale and the copy version, on the hire | Pausing or ending the hire; switching a tool off |
| That the employee can read pages a person has open while working with them | Each member, the first time an employee asks to use their page | A per-member acknowledgement | A switch in the sidebar; closing the sidebar |
| Wider access in a new revision | An owner or admin | A new consent against the new hash | Declining; the hire stays on the old revision |

Page reading is pull-only: the page agent observes when a run that the
member is part of asks, and at no other time. There is no background
capture, no recording and no screenshot.

## Disclosure

The disclosure rules apply unchanged, and two cases matter here.

- **A page shows what one person may see.** A manager's view of the
  partner's product may include what a colleague's does not. Page reads
  therefore stamp the member's own scope, exactly as a personal browser
  session does, and a reply built on them is restricted to that person even
  in a thread others can open.
- **An API read under the merchant's credential is the merchant's.** It
  stamps the team scope. Under per-member OAuth it stamps the member.

Every new read added by this plan registers its source in the same change.
An empty basis means unrestricted, so a read that forgets fails open.

## Audit

Every tool call, approval and grant is in the existing audit trail, in the
merchant's organisation. Two views are built on it:

- **Activity**, per hire, in the sidebar: what the employee did, when, on
  whose instruction, with what it read and what it changed — the record a
  merchant would expect of any employee with access to the books.
- **Programme audit**, in the Console: enrolment, keys, reviews, rollouts
  and suspensions — the partner's and Nessie's own actions. It contains
  nothing from inside a merchant.

A partner call made with a member assertion is audited as that member, with
the partner recorded as the route by which they arrived.

## Data protection

This section states the positions the design takes; the agreement and the
notices are for counsel.

- **Roles.** A merchant decides what its business data is used for. Under
  partner-pays, the partner provides the service to the merchant and Nessie
  processes on the partner's behalf; under merchant-pays, Nessie provides it
  to the merchant directly. Model providers reached through Ledger and the
  identity and billing services are further processors. The partner
  agreement and a data processing agreement say which.
- **Minimisation is built in, not promised.** An API operation's output
  projection drops fields no offer needs before a run sees them. The page
  agent omits password and card fields and anything the partner fences. The
  site map holds no merchant data. Webhooks carry pointers.
- **Where data is.** Nessie's production is one self-hosted deployment. A
  partner that needs a particular region needs a deployment there; nothing
  in this design moves data between deployments. Which regions the model
  providers behind Ledger process in is part of the same answer and belongs
  in the processing agreement.
- **Retention.** Conversations, documents and task history belong to the
  merchant's organisation and are kept while it exists, then for a stated
  period after a hire ends or a merchant leaves. The content-free run
  billing origin is financial evidence and is kept as the billing standard
  requires.
- **Leaving.** Offboarding ends hires, offers an export of the merchant's
  documents, tasks and conversations, and starts UOA's deletion workflow for
  the organisation; Nessie deletes the organisation's data when UOA's
  deletion job says so. A merchant that has opened the full product is no
  longer the partner's to offboard.
- **A person's requests.** Access, correction and erasure for a member go
  to whoever provides the service to that merchant, and are executed in UOA
  for identity and in Nessie for content.

## Transparency

- The employee is an AI and the sidebar says so on the hire screen, in the
  header of every conversation, and in the first message of each hire. The
  framing as an employee is a job description, not a disguise.
- "Provided by Nessie through <partner>" is fixed text a listing cannot
  remove.
- The agent follows the honesty standard
  (`docs/agent-honesty-and-third-party-harm.md`): it says what it did, what
  it could not do, and when it is unsure.
- Any mail it sends is sent as itself, from its own address, after a person
  approved it.

## Limits for finance work

These are properties of the programme, on every offer's `never` list, and
not something a listing or a merchant can relax.

| The employee | Never | Because |
|---|---|---|
| Records, categorises, reconciles, summarises, drafts | Moves money, makes or approves a payment, or initiates a transfer | A wrong entry is corrected; a wrong payment is gone |
| Prepares a return or a filing for a person to review | Submits one to an authority | The person signing is the person liable |
| Explains what the figures show | Gives tax, legal or investment advice as a professional would | It is not one, and says so |
| Works from the merchant's own records | Invents a figure it cannot trace | Every number in a report links to the orders, payments or documents it came from |
| Reads the pages and systems it was granted | Reads or types a password, a card number or a one-time code | The page agent omits those fields; nothing asks the model to behave |

A report is built to be checked: it lists its sources, states the period and
the method, and separates what was read from what was estimated. When the
employee is wrong, the correction is a new entry and a note, not an edit
that hides the first.

## Stopping things

Each switch is in the Console, is audited, and says what it stops before it
is confirmed.

| Switch | Stops | Who |
|---|---|---|
| Suspend a partner | Every session it vouched for; every hire's routines | Nessie staff |
| Suspend a merchant | That merchant's sessions and routines | The partner; Nessie staff |
| Close a listing to new hires | New hires only | The partner |
| Reverse a rollout | Returns hires to the previous revision | The publisher |
| Withdraw a revision | Nobody new can be pinned to it | The publisher |
| Turn off an operation or a flow | That one capability, everywhere | The partner; Nessie staff |
| Turn off the page transport for a partner | All page work; chat continues | Nessie staff |

## Before live

- A security review of the new credential kinds, the allowlist, the frame
  route's headers and the bridge protocol.
- The isolation suite and the injection corpus green on the real stack.
- An external penetration test of the partner API and the Bridge before the
  first partner beyond the design partner.
- The partner agreement, the data processing agreement and the consent
  wording approved by counsel.
