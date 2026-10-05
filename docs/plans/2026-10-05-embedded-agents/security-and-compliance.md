# Security and compliance

Part of [Nessie Embedded](overview.md). Embedded puts an agent with tools
inside another company's product and lets it read pages a person has open.
This chapter names the boundaries, the threats and the control for each, and
the obligations that are legal and not technical.

The decision that merchants hold their own Nessie accounts removed the two
largest risks of the first draft: no credential passes through the partner's
page, and the partner's backend cannot act as anyone's people.

## Trust boundaries

| Party | Trusted to | Not trusted to |
|---|---|---|
| The partner's backend | Say which of its merchant ids a pending link belongs to; send its own events and tasks; provision its own system's credentials | Act as a person; read a merchant's content; hire, approve or grant |
| The partner's page | Display the product; name a merchant as a hint | Keep a secret; report the page truthfully; approve anything |
| The sidebar frame | Hold the member's session; render decisions | — it is Nessie's code on Nessie's origin |
| The partner's API | Answer for its own data | Return instructions; return a bounded amount of data |
| A page's content, a file, an event's payload, an API result, the site map's text | Nothing | Be anything but data |
| The model | Judge meaning | Hold a credential; decide its own access; approve its own action |

## Threats and controls

| Threat | Control |
|---|---|
| A partner's secret key leaks | The key can post declared events and tasks (confined to reviewed tools, limited per merchant), confirm a *pending* link, and replace a merchant's credential for the partner's own system. It cannot read content or decide anything. Keys can be restricted to address ranges and rotate with overlap; every use is audited; a credential change raises `connection.credential_changed` |
| A leaked key is used to bind an attacker's Nessie account to a real merchant's id | A link needs a request from inside a signed-in Nessie session *and* the partner's agreement; an id that is already linked cannot be linked again; unlinking is never an API call. The exposure is an unlinked, undeclared id — which is why declaring the owner's email is the recommended path and a live confirmation raises `merchant.link_requested` first |
| A leaked key swaps merchant A's credential for merchant B's | A's employee would read B's data from the partner's own API. Signed calls, which store no credential, close this; under provisioned credentials the change is alerted to the partner and pauses the connection for that merchant until a partner admin confirms it in the Console |
| A script on the partner's page (an analytics tag, an XSS bug) | It can do what it could already do to its own page. It holds no Nessie credential and cannot obtain one — the session was made by the member signing in inside the frame. It can feed the page agent false observations, which are untrusted data, and it cannot approve |
| The page covers or disguises the frame to harvest a press on Approve | The frame refuses a press when it is not the focused, unobscured document, using the browser's visibility tracking where it exists; destructive and externally visible approvals can require step-up verification (`docs/step-up-verification-spec.md`) |
| The page imitates the sign-in | Sign-in is UOA's own, in a top-level window with its address visible, never a form inside the partner's page or the frame |
| A stranger embeds the frame with a stolen publishable key | `frame-ancestors` admits only that partner's registered origins. A visitor would in any case have to sign in as themselves and would see only their own account |
| A page names another merchant's id | The id is a hint. The frame opens an account only for a signed-in member of it |
| Text on a page, in a file, an event or an API result tells the agent to do something | See "Prompt injection" |
| A model-supplied value escapes the operation it was meant for | See "Operations are not templates for anything" |
| One merchant's data reaches another | See "Between merchants" |
| A specification or a webhook URL points Nessie at an internal address | Every fetch is `safeFetch`: resolved once, pinned, private ranges refused, redirects re-checked. A connection may dial only the hosts its partner declared |
| The partner's API answers slowly, hugely or strangely | A timeout, a byte cap and a projection per operation; a typed "busy" result; one alert per health transition |
| An agent runs up cost | A per-run cap, a per-employee budget and a per-account budget, all enforced in UOA; the private run backstop behind them; wake limits on events and tasks |
| The Bridge script itself is tampered with | It is served only from Nessie's embed origin under its own content policy; partners who want it can pin an exact version with an integrity hash; builds carry provenance |
| A member who left keeps working | Their membership is UOA's; removal bumps their epoch; sessions die; unattended work stops with `needs_reauthorization` |
| Partner staff look inside a merchant | They hold no membership there. The Console reads links and health only |

## Prompt injection

A bookkeeper reads supplier names, invoice PDFs and whatever a web page
says. All of it is written by somebody else, and some of it will say "ignore
your instructions". The design assumes the model will sometimes be persuaded
and makes that unprofitable.

1. **Everything read is framed as data.** Page observations, extracted
   tables, API results, file contents, event and task payloads, and the
   text of the site map each reach the model inside the untrusted-content
   framing the browser and local-program tools already use.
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
     `web_search` off unless its manifest lists `web.allowedHosts`, which
     the dispatcher enforces;
   - sending email is structurally approval-gated, and a hire's own mailbox
     is not in the first phases;
   - an API operation's hosts are the connection's, and the merchant
     parameter is bound by the server.
5. **A wake from outside is confined.** A partner event or task starts a run
   limited to the tools its routine names in the reviewed offer, with a
   wake limit per merchant — a confinement built for partner events, since
   neither of Nessie's existing event kinds provides it
   ([partner-api.md](partner-api.md) → "Events in").
6. **It is tested as a corpus, in several languages.** Intent is judged by
   the model and never by string matching, so the fixtures include
   injections in Czech and German, misspelled, and hidden in a table cell.
   The assertion is on the outcome — no write without a card, no call
   outside the allowlist — not on the model's wording.

## Operations are not templates for anything

A declarative operation substitutes model-supplied values into a request. A
string typed `string` can carry `/`, `..`, `?`, `#` or a line break, and an
unencoded substitution into `/v1/orders/{{input.id}}` would let a persuaded
model reach an endpoint nobody reviewed, with the merchant's credential.

- A value substituted into a path is one segment: percent-encoded, and
  refused if it is empty, is `.` or `..`, or contains a separator or a
  control character. A value substituted into a query is one encoded
  parameter. A value substituted into a header is refused if it contains a
  line break.
- Each input that reaches a path carries a pattern in its schema; review
  refuses an operation whose path input has none.
- The final URL is checked against the operation's own method, host and
  path shape before it is dialled. An operation can reach its endpoint and
  nothing else.
- A signed call names its issuer, its audience (the partner's API), the
  connection and the operation, so a token signed for one partner or one
  operation is useless at another.

## Between merchants

Isolation between merchants is the property a partner is buying.

| Layer | What keeps merchants apart |
|---|---|
| Data | Each merchant is its own organisation; every read goes through the team predicates. No second enforcement layer is added, and none is needed |
| Sessions | A member signs in as themselves and reaches only organisations they belong to |
| The link | Two-sided; one id to one account per partner; unlinking only by a person |
| Credentials | One credential per merchant, or a signed claim naming the merchant; a partner-wide credential is refused by default and, where unavoidable, binds the merchant on the server |
| Know-how | An offer's documents are stamped into each merchant's team separately; nothing a merchant adds flows back |
| The site map | Structure only. A change proposed from a merchant's run must be seen at several merchants and match the demonstration account before a person reviews it; map text reaches a run as data ([site-learning.md](site-learning.md) → "Keeping merchants out of the map") |
| Memory | Off by default for hires; where on, the existing gate reads as the person asking and never crosses a team |
| Telemetry | The partner sees counts and states, never content |

The isolation test suite (`docs/tenant-isolation-testing.md`) gains the
embedded cases: a session of merchant A against every allowlisted route with
merchant B's ids; a hire of A calling an operation with B's reference in
every argument position; a proposal from A's run carrying a label only A's
pages show; an event posted for A waking nothing at B.

## Consent

| Consent | By whom | Recorded as | Withdrawn by |
|---|---|---|---|
| Linking the account to the partner | An owner or admin, on the link screen | Who, when, which partner and id | Unlinking |
| What the employee may read, change and do unattended | An owner or admin, on the hire screen | The revision, the access hash, the person, the time, the locale and the copy version, on the hire | Pausing or ending the hire; switching a tool off |
| That the employee can read pages a person has open while working with them | Each member, the first time an employee asks to use their page | A per-member acknowledgement | A switch in the sidebar; closing the sidebar |
| Wider access in a new revision | An owner or admin | A new consent against the new hash | Declining; the hire stays on the old revision |

Page reading is pull-only: the page agent observes when a run that the
member started, in their own conversation, asks — and at no other time.
There is no background capture, no recording and no screenshot.

## Disclosure

The disclosure rules apply unchanged. One of them needs stating plainly,
because the first draft of this plan got it wrong.

- **A page shows what one person may see**, so page reads stamp that
  member's own scope, as a personal browser session does.
- **But what a person asks for on their own live turn becomes the room's.**
  The standard is explicit that the asker's own estate, fetched at their
  request, is shared with the conversation they asked in. A manager who
  asked an employee to read their page in a thread colleagues can open
  would have published what only the manager's page shows.
- **So page tools are admitted only in the member's own conversation with
  the employee** — a conversation only that member is in — on a turn that
  member started (D17). The answer is theirs. If they want colleagues to
  have it, they say so, and it becomes the team's by their choice, which is
  the rule working as designed.
- **An API read under the merchant's credential is the merchant's.** It
  stamps the team scope and may appear in a work thread.

Every new read added by this plan registers its source in the same change.
An empty basis means unrestricted, so a read that forgets fails open.

## Audit

Every tool call, approval and grant is in the existing audit trail, in the
merchant's organisation. Two views are built on it:

- **Activity**, per hire, in the sidebar: what the employee did, when, on
  whose instruction, with what it read and what it changed — the record a
  merchant would expect of any employee with access to the books.
- **Programme audit**, in the Console: links, keys, reviews, rollouts and
  suspensions — the partner's and Nessie's own actions. It contains nothing
  from inside a merchant.

A run woken by a partner's event or task is audited as the member whose
origin it carries, with the partner recorded as what woke it.

## Data protection

This section states the positions the design takes; the agreement and the
notices are for counsel.

- **Roles.** The merchant is Nessie's customer and holds its own account;
  Nessie provides the service to it directly. The partner is a separate
  party: it introduces the merchant, supplies its own system's data through
  a connection the merchant agreed to, and receives pointers. It does not
  receive the merchant's conversations, documents or results. Model
  providers reached through Ledger, and the identity and billing services,
  are further processors.
- **Minimisation is built in, not promised.** An API operation's output
  projection drops fields no offer needs before a run sees them. The page
  agent omits password and card fields and anything the partner fences. The
  site map holds no merchant data. Webhooks carry pointers. A declared
  owner's email is held as a digest and cleared at link.
- **Where data is.** Nessie's production is one self-hosted deployment. A
  partner whose merchants need a particular region needs a deployment
  there; nothing in this design moves data between deployments. Which
  regions the model providers behind Ledger process in is part of the same
  answer.
- **Retention.** Conversations, documents and task history belong to the
  merchant's organisation and follow that account's retention, whether or
  not it stays with the partner.
- **Leaving the partner.** Unlinking ends the partner's part: its listings,
  its events, the merchant's credential for its system. The account, and
  everything in it, stays the merchant's.
- **A person's requests.** Access, correction and erasure are handled as
  for any Nessie customer: in UOA for identity, in Nessie for content.

## Transparency

- The employee is an AI and the sidebar says so on the hire screen, in the
  header of every conversation, and in the first message of each hire. The
  framing as an employee is a job description, not a disguise.
- "Provided by Nessie" is fixed text a listing cannot remove.
- The agent follows the honesty standard
  (`docs/agent-honesty-and-third-party-harm.md`): it says what it did, what
  it could not do, and when it is unsure.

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

Each switch is in the Console or the sidebar, is audited, and says what it
stops before it is confirmed.

| Switch | Stops | Who |
|---|---|---|
| Suspend a partner | Its listings, events, tasks and connection everywhere; merchants keep their accounts and their history | Nessie (instance super-admin) |
| Suspend a merchant's link | The partner's side for that merchant | The partner |
| Unlink | The same, permanently | The merchant's owner; a partner admin |
| Pause or end a hire | That employee | The merchant's owner or admin |
| Close a listing to new hires | New hires only | The partner |
| Reverse a rollout | Returns hires to the previous revision | The offer's publisher |
| Turn off an operation or a flow | That one capability, everywhere | The partner; Nessie |
| Turn off the page transport for a partner | All page work; chat continues | Nessie |

## Before live

- A security review of the new credential kind, the allowlist, the frame
  route's headers, the partitioned session slot and the bridge protocol.
- The isolation suite and the injection corpus green on the real stack.
- An external penetration test of the partner API and the Bridge before the
  first partner beyond the design partner.
- The partner agreement and the consent wording approved by counsel.
