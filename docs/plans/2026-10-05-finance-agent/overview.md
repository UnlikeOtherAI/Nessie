# Finance agent — the CFO experience on Nessie

Status: plan, 2026-10-05. This directory is the contract for the build. Where
a chapter and the code disagree, the code wins and the deviation is reported;
where a brief and a chapter disagree, the chapter wins.

Integration clarification: input cards and secure credential cards already
exist. This work extends their blocks, destinations and continuation behavior;
it does not introduce a second card system. The owner also reports an existing
Xero MCP connection. The source inventory below does not establish what is
configured in a running installation, and must not be used as authority to
replace that connection. The owner approved prompt revisions requiring a
drafts/full choice, prior research of applicable local rules from trustworthy
(preferably government) sources, and independent adversarial subagent review of
all agent-driven calculations. The research and review wording is implemented.
The scope of full mode is awaiting clarification; the current CFO still has an
enforced drafts-only boundary, so the revised experience is not ready to merge.

## Table of contents

| File | Concern |
|---|---|
| [answer-cards-and-steering.md](answer-cards-and-steering.md) | The `choice` block, a typed reply resuming a run that waits on a card, counted to-do steps, a message reaching a working run, pause |
| [handoff-and-secure-entry.md](handoff-and-secure-entry.md) | The sign-in card's *Open computer* doorway, a continuation keeping its browser, and a password entered into a page without a model holding it |
| [drafts-only-boundary.md](drafts-only-boundary.md) | The boundary on the run: where it is recorded, the three layers, what cannot lift it, its proofs and its honest limits |
| [xero-evidence-and-cfo.md](xero-evidence-and-cfo.md) | Xero as a first-party catalogue app and its connect ladder, saving and reading PDF evidence, the CFO blueprint and its prompt |
| [ui.md](ui.md) | Every admin surface to the row: anatomy, states, copy, test ids, and the fixture suite |
| [waves-and-verification.md](waves-and-verification.md) | Who builds what on which paths, every verification case, the live proof, and the adjudication log |
| [integration-verification.md](integration-verification.md) | Observed integration checks, proof limits and the remaining mode decision |

## Objective

A person points an agent at their live commercial and financial accounts and
it reconstructs bookkeeping end to end — the reference case is a lapsed VAT
catch-up after an accountant left — stopping short of any irreversible
financial action. It sweeps mail for receipts, pulls order histories from
shops through a browser, sorts business from personal by the person's own
rules, connects the accounting system, and creates **draft** bills with the
source PDFs attached. A person approves and pays.

The reference is the "CFO" agent in the Cursor-built multi-agent desktop
client (bundle `com.anysphere.sand`). It was observed read-only. How its
hand-off browser, its secure field and its checkpoints work underneath is not
observable; nothing here depends on guessing them.

## What made the reference feel right

1. **Credential isolation.** *Open computer*: the agent opens the pages, a
   card hands the browser to the person, they sign in, they hand it back.
   *Secure form*: a password or client secret is typed into a field whose
   contents the model never receives.
2. **Do–say loops with real numbers.** Each step is announced and then
   reported with counts, including what failed.
3. **Decisions as structured choices.** Single choice, multiple choice,
   lettered options, always with "type your own answer".
4. **Judgement with flagging.** It applies the person's rule, flags what looks
   personal or non-compliant, and asks for account codes instead of assuming.
5. **Runtime connector provisioning.** It pauses work, offers a managed
   connection or the person's own API app, stores the secret through the
   secure field, and recovers from a real configuration error.
6. **A hard financial boundary.** It drafts. It never approves or pays.

## What Nessie already has

Read from code on 2026-10-05, not from plans. Most of the capability exists;
the gaps are narrower than the brief assumed.

| Mechanic | Agents and runs | Browser | Connectors and secrets | Cards and approvals |
| --- | --- | --- | --- | --- |
| 1a. Open computer | **Reuse.** A run parks on a card (`waiting_input`) and a press starts its continuation. | **Reuse.** Browserbase sessions, saved tabs that come back as themselves, the live canvas, the 90 s control lease, and a person resuming and driving an agent's browser in that agent's private home. | — | **Extend.** The sign-in card sends the person to their conversation with themselves and names one service. It gains the pages to sign in to, a doorway onto the agent's own tabs where the person may drive them, and a hand-back that resumes the run. |
| 1b. Secure form | **Reuse.** | **New.** Nothing types a secret into a page. `browser_act type` takes its text from the model. | **Extend.** A `secret` block already reaches a connector credential, a dashboard source, a Browserbase key or the vault without the model seeing it. A static OAuth client secret has no such destination and sits in plain JSON on the catalogue row. | **Reuse** the press transaction and its absence guarantees; **new** destination for a page. |
| 2. Do–say loops | **New** blueprint prompt. | **Reuse.** | — | **Extend.** A to-do step has a status and no count; the chat card shows only "3 of 9 steps". |
| 3. Structured choices | **Extend.** A typed message while a run waits on a card pends behind it until the card is pressed. | — | — | **Extend.** `select` is single-choice and renders as a dropdown; `chips` display only; no multiple choice; no own-answer field. |
| 4. Judgement with flagging | **New** blueprint prompt. Rules and the purchase register live in spreadsheets (`sheet_*`), which exist. | — | **New** reads: chart of accounts, tax rates, contacts. | — |
| 5. Connector provisioning | **Extend.** `app_connect_request` answers `offered` and nothing wakes the agent when the connection completes. | — | **Extend** the connect ladder for a person's own OAuth app and for classified configuration errors (recovery today is a rejected MCP credential only). **New** Xero connector: none exists, and the public Xero MCP server has no attachment upload. | **Reuse** the connection card. |
| 6. Hard boundary | **New.** No agent attribute confines a run in code. | **New.** A cloud browser has no origin fence and a signed-in shop can be bought from. | **New.** MCP read-only annotations are stored and never read; there is no per-connector endpoint allow-list. | **New.** Every deny today is a policy rule an organisation admin can delete. The only non-overridable refusals are builtin tool ids in code. |
| Long work | **Reuse** crash-resume in place, the tool-effect ledger, budgets and continuations. **Extend:** no pause, and a message sent mid-run is not delivered until the run ends. | **Reuse** downloads into `FileService`. | **Extend.** `gmail_attachment_read` returns text and cannot save a PDF. | **Reuse.** |

Three findings change the brief's ranking.

- **Interactive takeover of the cloud session is already solved.** The canvas
  WebSocket, the control lease, the agent being locked out while a person
  drives, and canvas frames that never reach a model are all in production.
  The brief's hardest item is a card and a doorway, not a browser.
- **The boundary is the largest gap, and the browser is where it is weakest.**
  A connector can be made provably draft-only. A browser signed in to a shop
  cannot be made provably unable to buy; it can be fenced, tripwired and
  reviewed. The plan says which layer is which.
- **The job itself is blocked by plumbing nobody would list as a feature:** a
  receipt PDF in Gmail cannot be saved, and there is no accounting connector.

## Decisions

1. **One card system.** Every new surface is a block or a server-written card
   in the existing `AgentCard` system. No card kind is added.
2. **The hand-off is the agent's own tabs where the person may drive them.**
   In the private home of an agent and a person, *Open computer* opens that
   conversation's Browser tool, resumes the agent's browser with the tabs it
   left, and gives the person the controls. Everywhere else the card keeps
   today's doorway to the person's own browser on the same login store. The
   run still releases its browser when it parks; nothing bills while a card
   waits.
3. **A secret for a page is delivered by the worker, not typed by the model.**
   The press seals the value; the continuation run asks the worker to enter
   it by id into a password field on the origin the card named; every
   model-visible browser output of that session is scrubbed of it.
4. **Drafts only is a property of the run, set in code.** A blueprint or an
   owner turns it on for an agent; nothing turns it off. It is copied onto
   each run and inherited by everything that run starts. It is checked before
   policy rules, standing consent and approvals, so none of them can lift it.
5. **Xero is a first-party connector.** It requests no payment scope, so the
   provider refuses a payment whatever Nessie does, and its one request
   builder has no path that sets a status other than `DRAFT`.
6. **Rules and the register are documents.** A rulebook sheet and a purchase
   register sheet per company, read whole at the start of work. They are
   visible, editable and versioned, and they are also the resume state. No
   new memory store.
7. **The agent is a global blueprint named CFO**, reached in its per-person
   conversation, which is the private home where the personal browser opens.

## Build sequence

Ranked by what is missing and what fails worst if it is wrong, then ordered by
dependency. Each slice is one pull request that leaves a person with
something they can reach.

| # | Slice | Why here | Chapter |
| --- | --- | --- | --- |
| 1 | Answer cards: choice block, own answer, a typed reply resumes a waiting run, counted progress | Smallest, unblocks every later conversation, no new authority | [answer-cards-and-steering.md](answer-cards-and-steering.md) |
| 2 | Open computer and secure entry | The credential-isolation guarantee, with its proof | [handoff-and-secure-entry.md](handoff-and-secure-entry.md) |
| 3 | Drafts-only boundary | Must exist before any finance tool does | [drafts-only-boundary.md](drafts-only-boundary.md) |
| 4 | Xero connector and its connect ladder | The first tool the boundary governs | [xero-evidence-and-cfo.md](xero-evidence-and-cfo.md) |
| 5 | Evidence: save a mail attachment, read a PDF | Without it there is nothing to attach | same |
| 6 | Steering: a message reaches a running run; pause | Two-hour sessions | [answer-cards-and-steering.md](answer-cards-and-steering.md) |
| 7 | CFO blueprint, rulebook and register | Assembles the rest | [xero-evidence-and-cfo.md](xero-evidence-and-cfo.md) |
| 8 | Live proof on real providers | The acceptance test | [waves-and-verification.md](waves-and-verification.md) |

The admin surfaces are specified to the row in [ui.md](ui.md). Who builds
what, on which files, and every verification case are in
[waves-and-verification.md](waves-and-verification.md).

## Open risks, and what to prototype first

1. **A signed-in shop can be bought from.** The browser fence, the payment
   tripwire and the independent reviewer reduce this; none proves it away.
   *Prototype first:* run the tripwire and the reviewer over recorded
   order-history sessions on the five shops and count false blocks and missed
   purchase paths before the CFO is given a shop login.
2. **Page secrets echo.** A "show password" control, or a page that mirrors
   the field, puts the value where an observation can read it. The scrub is
   exact-match; a page that transforms the value defeats it. *Prototype:* the
   canary suite in the hand-off chapter, including a mirroring page and a
   transforming page, and decide from it whether observation of a tab is
   withheld until it navigates.
3. **Order-history scraping is slow and brittle.** The reference admitted it
   ("the rest got flaky"). A run is 45 minutes and a browser session ten.
   *Prototype:* one shop, three years of orders, measured pages per minute and
   failure rate, with the register as resume state.
4. **Xero limits.** An uncertified app is capped at 25 connected
   organisations, refresh tokens rotate on every use and expire after 60 days
   idle, and the API allows 60 calls a minute per organisation. Granular
   scopes apply to apps created after 2 March 2026.
5. **Invoice extraction quality.** VAT numbers, addressee and net/VAT/gross
   must come from the PDF, not from the order page. *Prototype:* twenty real
   invoices through the PDF read path, checked by hand.
6. **Live verification needs accounts only the owner has:** a Xero developer
   app and demo company, a Browserbase key, a real mailbox and a model
   provider. They are listed with the proof script.
