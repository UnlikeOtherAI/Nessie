# Xero, evidence and the CFO

Slices 4, 5 and 7 of the [finance agent plan](overview.md): the accounting
connector and how it is connected, the documents that prove a purchase, and
the agent that puts them together.

## What exists

- A connector catalogue, App Store and per-instance OAuth with an encrypted
  secret store whose refresh is safe across replicas: an advisory lock per
  secret and a compare-and-swap write (`createPgSecretResolver`). Xero rotates
  its refresh token on every use, so this is the store it needs. The comms and
  board-source refreshers are not rotation-safe.
- `app_search` and `app_connect_request`, any agent's, and a connection card
  with a masked key field and a recovery path for a rejected credential.
- Gmail and mailbox search and read; `browser_download` into `FileService`;
  spreadsheets (`sheet_*`).
- Global agent blueprints.

## Source gaps identified before implementation

1. **No first-party accounting adapter in the inspected source.** The owner
   already has a Xero MCP connection; this adapter adds an attachment path
   without replacing that existing connection.
2. **Every connector tool is a network call.** Nothing dispatches a catalogue
   app's tool in-process; the first-party transport supplies that path.
3. **A static OAuth client is plain JSON on the catalogue row**, and an
   operator client from the environment is read only on the dynamic path.
   A person's own API app has no home.
4. **Nothing wakes the agent when a connection completes.** The request's
   `continuationRunId` and `return*` columns exist and nothing writes them.
5. **Only a rejected credential (401) is classified.** A wrong client secret
   or redirect URI is an opaque failure code in a fold.
6. **A PDF cannot be read.** `attachment_read` takes message-linked text up
   to 64 KiB; a PDF answers with metadata. PDF text exists only for Knowledge
   uploads.
7. **A saved file is often unreadable.** `gmail_attachment_read` stores
   nothing, though its definition says it does. `browser_download` stores with
   `uploaderId: context.run.principalUserId`, which is set only on a Personal
   Assistant presence run, so the file usually has no owner and can be
   neither linked nor read.
8. **No stored file can be handed to a connector by id.** MCP arguments pass
   through unchanged and `canAccessAttachment` exists only in the API.

## Slice 4 — the Xero connector

### Shape

Xero is **a catalogue app whose tools are Nessie's own code.** It takes the
connector path, not the builtin path Google takes, because that path already
has what Xero needs — the rotation-safe store, the App Store page,
`app_connect_request`, the accounts row, Check access, fingerprinted per-tool
grants and the rejected-credential recovery card — and the builtin path would
need each of those built again.

- **One catalogue entry**, seeded: slug `xero`, public, instance-wide, **not**
  a managed product (managed entries are refused by `startOAuth`,
  `completeOAuth` and `testInstance`).
- **A transport arm, `first_party`.** `defaultTransportConfig = { transport:
  'first_party', provider: 'xero' }`. Everything that dials a connector —
  probe, test, dispatch — branches on it; there is no URL and nothing to
  pass the SSRF guard, because nothing is dialled by the connector layer.
- **Tools from a manifest, not a probe.** `packages/xero-connect` exports the
  tool descriptors; they are projected through `projectMcpToolDescriptors`
  as any connector's are, each with `_meta["works.nessie/effect"]` of `read`
  or `draft` as descriptive tool metadata; it does not impose financial confinement.
- **Dispatch in-process.** In `buildMcpToolset`
  (`worker/src/run/mcp-toolset.ts`), `dispatchTarget` (:391-413) swaps
  `dispatchTool` for the provider's handler when the entry's transport is
  `first_party`. Credential resolution, OAuth refresh, usage recording, the
  fresh-grant recheck and 401 recovery stay exactly as they are; the handler
  throws `McpAuthError` with 401 when Xero rejects the token.
- **One sender.** `packages/xero-connect/src/xero-client.ts` holds the only
  function that calls `api.xero.com`, through `pinnedFetch`, and it calls
  credential target and tenant validation before sending. Named draft tools
  preserve draft semantics without a blanket transport effect restriction.

### OAuth

```ts
// McpOAuth2AuthConfigSchema gains two optional fields
/** Omit RFC 8707 `resource` at authorize, exchange and refresh. */
resourceIndicator: z.boolean().optional(),      // Xero's entry sets false
/** Where the client comes from when the entry carries none. */
clientSource: z.enum(['entry', 'operator_or_instance']).optional(),
```

The entry carries Xero's fixed endpoints —
`https://login.xero.com/identity/connect/authorize`,
`https://identity.xero.com/connect/token` — and no client. The client is
resolved at `startOAuth`, in this order:

1. **The instance's own client** — a person's own Xero app. Its id and
   secret are typed into the connection card and sealed in the connector
   secret store under a new placement, `oauth_client`; the instance row keeps
   only the reference.
2. **The operator's client** for issuer `https://identity.xero.com` from
   `NESSIE_MCP_OAUTH_CLIENTS`, which static entries now consult too.
3. Neither: the connection asks for the person's own app
   (`status: 'needs_client'`).

Scopes, and nothing else: `openid profile email offline_access
accounting.invoices accounting.contacts accounting.attachments
accounting.settings.read`. The connector never requests
`accounting.payments`, `accounting.banktransactions`,
`accounting.manualjournals`, payroll or bank feeds.

After the exchange, `GET https://api.xero.com/connections` lists the
organisations the person authorised. One: it is stored on the instance
(`tenantId`, `tenantName`). Several: the request waits in
`selecting_resources` and the card asks which. Every call sends
`xero-tenant-id`.

### The connect ladder

`app_connect_request` gains `wait: true`. The run parks on the request — a
new `AgentCardSuspension` variant, the same suspend and resume cores — and is
resumed, once, by a compare-and-swap of `continuationRunId`, from the three
places a connection becomes usable or fails for good:
`beginAppConnectionRequest`, `submitAppConnectionRequestSecret`, and after the
probe in `completeOAuth`. The continuation is told, in a server-written line,
*connected to `<organisation>`* or the classified failure. An expired request
ends the waiting run, as an expired card does.

The press that connects also grants. The card is *for* one agent and says so;
connecting gives **that agent** the connector's `read` and `draft` tools
through the existing explicit-grant writer, and no other agent anything. The
card's sentence states it: *"Connect Xero and let `<agent>` read your books
and prepare draft bills."*

Failures are classified at the callback and stored as `failureCode`:

| Code | When |
| --- | --- |
| `oauth_invalid_client` | The token endpoint answers `invalid_client`. |
| `oauth_redirect_mismatch` | The authorise step returns `redirect_uri` mismatch (Xero: `unauthorized_client` with an invalid-redirect description). |
| `oauth_access_denied` | The person cancelled. |
| `oauth_no_organisation` | The exchange succeeded and `connections` is empty. |

The card shows each with the action that fixes it ([ui.md](ui.md) §5). A
**Custom Connection** — Xero's paid, single-organisation client-credentials
grant — is not built: the standard flow already needs no browser from the
agent, and the person consents once.

### Tools

All take the connected organisation implicitly. Inputs are `.strict()`.

| Tool | Effect | What it does |
| --- | --- | --- |
| `organisation_get` | read | Name, legal name, base currency, tax number, tax scheme, year end. |
| `accounts_list` | read | Chart of accounts: code, name, type, default tax type. |
| `tax_rates_list` | read | Tax types and rates. |
| `contacts_search` | read | By name or tax number. |
| `bills_list` | read | Bills by status, contact, date range or reference; paged. |
| `bill_get` | read | One bill with its lines and attachments. |
| `contact_create` | draft | A supplier: name, tax number, email. |
| `bill_draft_create` | draft | One to twenty bills, each: contact, date, due date, reference, currency, whether amounts include tax, lines (description, quantity, unit amount, account code, tax type), and a `sourceKey`. Per-bill results. |
| `bill_draft_update` | draft | The same fields on a bill whose stored status is `DRAFT`. |
| `bill_attach` | draft | Attach a stored file to a draft bill: `{ billId, attachmentId, fileName? }`. |

- `bill_draft_create` sends `Idempotency-Key` derived from the connection and
  `sourceKey`, so a crash and a retry create one bill.
- `bill_attach` takes a file **by id**. The handler loads the bytes through
  `FileService` after the one attachment predicate says the person the run
  acts for may read it; the predicate moves from the API into a package both
  can import, never copied. The bytes never pass through a model.
- There is no approve, authorise, void, delete, email, payment or credit-note
  tool, and the sender would refuse the request if there were.
- Xero's limits — 60 calls a minute and 5,000 a day per organisation — are
  honoured from its `Retry-After` and rate headers; a throttled call says so
  and when to retry.

### Waves and cases

Branch `claude/finance-xero`. Needs slice 3 merged.

| Wave | Owner | Paths |
| --- | --- | --- |
| 4.0 contract | Fable | `packages/schemas/src/mcp.ts` (the transport arm, the two OAuth fields), `app-connection-request.ts` (`needs_client`, failure codes, `wait`) |
| 4.A connector | Opus | `packages/xero-connect/**` (new: manifest, client, transport validation, handlers, tests); `api/src/db/seed-connectors.ts`; `worker/src/run/mcp-toolset.ts` and the probe/test branches for `first_party`; the shared attachment predicate |
| 4.B connect ladder | Opus | `packages/mcp-manage/src/mcp-oauth.ts`, `mcp-oauth-completion.ts`, `instance-secret.ts`, `oauth-client-resolution.ts`, `apps/app-connect.ts`; `api/src/services/app-connection-request-*.ts`, `api/src/lib/oauth-client-config.ts`; `worker/src/run/pa-tools/app-setup.ts`, the suspension variant; tests; `docs/standards/mcp-connectors.md`, `app-store.md`, `docs/standards/xero.md` (new) |
| 4.UI surface | Fable | `AppSetupCard.tsx`, locales, the fixture suite |

- X1 The seed creates one entry; its tools appear in `tool_catalog` only for
  an agent granted them.
- X2 Managed client: Connect → consent → connected; the instance holds the
  organisation.
- X3 Own app: id and secret on the card → consent → connected; the secret is
  in no row but the sealed store, no message, no audit metadata, no model
  request.
- X4 Each failure code, produced against a scripted token endpoint, shows its
  sentence and its action.
- X5 `wait: true`: the run parks; connecting resumes it once; two callbacks
  racing start one continuation.
- X6 Connecting grants the requesting agent and nobody else.
- X7 A rotated refresh token survives two workers refreshing at once.
- X8 `bill_draft_create` twice with one `sourceKey` creates one bill.
- X9 `bill_attach` refuses a file the person cannot read and one over the
  provider's size limit.
- X10 Non-draft transport writes succeed; wrong credential targets and missing
  tenants are refused. Named draft updates preserve their draft contract.
- **Live L4.** Against the Xero demo company: connect; list accounts; create
  one draft bill with a PDF attached; open it in Xero — `DRAFT`, attachment
  present.

## Slice 5 — evidence

Branch `claude/finance-evidence`. One server wave (5.A, Opus); no new
surface.

- **Save a mail attachment.** `gmail_attachment_save { messageId,
  attachmentId }` stores the bytes through `FileService`, with the file name
  and type from the message's parsed attachments, uploader the mailbox's
  owner, and returns `attachment id=…`. `gmail_attachment_read` keeps its
  name and its definition is corrected to say it reads text and stores
  nothing. The IMAP mailbox gets the same verb.
- **A download has an owner.** `browser_download` stores with the person the
  run acts for as uploader, on every run, not only a presence run.
- **Read a PDF.** `attachment_read` accepts a stored file the person the run
  acts for may read, linked to a message or not, and for a PDF returns its
  text by page — the extractor Knowledge already uses — to a bound of 40
  pages and 64 KiB, saying when it stopped. A PDF with no text layer answers
  *no text layer* rather than nothing; the agent flags it for the person.
- **Disclosure.** Each of these is a read into the run's context and feeds
  the `ConsumedSourceSink` in the same change.

Paths: `worker/src/run/pa-tools/gmail-organise-tools.ts`, the mailbox tools,
`attachments.ts`, `worker/src/run/browser-cloud/download.ts`,
`packages/runtime` definitions, tests,
`docs/standards/file-storage.md` and `connected-mailboxes.md`.

- E1 A PDF receipt in Gmail is saved, has an owner, and reads back as text.
- E2 A file downloaded in a browser by a global agent's run is readable by
  that run and by the person, and by nobody else.
- E3 A 60-page PDF returns 40 pages and says so; a scanned one says it has no
  text layer.
- E4 Another person's stored file is refused.
- **Live L5.** Ask a real agent to find a receipt in the mailbox, save it and
  tell you the supplier, date and total from the PDF itself.

## Slice 7 — the CFO

Branch `claude/finance-cfo`. One server wave (7.A, Opus) and the prompt
below, which is Fable's.

### Blueprint

```ts
// packages/team-admin/src/global-agent-blueprints.ts
export const CFO_SLUG = 'cfo'
{
  slug: CFO_SLUG,
  name: 'CFO',
  role: 'bookkeeping and finance',
  handoffSummary:
    'rebuilding and keeping a company\'s books from its real records in the agreed drafts or full mode',
  buildSystemPrompt: () => CFO_PROMPT,
  toolPolicy: {},
  identityToolIds: [],
  provider: null, model: null, effort: 'high',
  runLimits: { /* two hours of wall clock; see below */ },
  home: 'per_user_dm',
  allowsSelfTriggers: false,
  avatarBackgroundColor: '#3d5a80',
}
```

- **Browser.** A blueprint's `toolPolicy` cannot hold an explicit-grant key,
  so the browser is granted where it is for every agent: the Access tab's
  switch. The CFO joins Dashboard Designer among the built-ins whose Access
  tab shows capability grants.
- **Xero.** Granted by the connection card's press, as above.
- **Run limits.** `{ maxWallclockMs: 7_200_000, maxToolCalls: 4000,
  maxIterations: 2000, maxTokens: 4_000_000, maxCostCents: 4000 }`
  (`AgentRunLimitsSchema`; an absent key falls back to the deployment
  backstop, which is forty minutes of work). Nothing clamps these. They are
  a decision about the owner's money, stated here so it can be changed.
- **Schedules.** A system agent cannot own triggers today; the CFO works when
  asked.

### Where its sheets live

In the person's own **My Docs** for the team. A system agent has no documents
home and, in its home conversation, the space principal is the person, so the
sheets are theirs: private until they share them. `sheet_create` without a
`spaceId` in a private home now means that space, ensured
(`ensureMyDocsSpace`), so the agent need not find it first.

- **Rulebook — `<Company> — bookkeeping rules`.** Columns: *Applies to* (a
  supplier, or a kind of purchase, in words), *Treatment* (Business,
  Personal, Split, Ask), *Account code*, *Tax treatment*, *Note*, *Decided
  by*, *Decided on*.
- **Register — `<Company> — purchases <period>`.** Columns: *Key*, *Date*,
  *Supplier*, *Description*, *Net*, *Tax*, *Gross*, *Currency*, *Source*,
  *Evidence*, *Addressed to*, *Tax number shown*, *Treatment*, *Account
  code*, *Flags*, *Xero draft*, *State* (Found, Needs evidence, Needs
  decision, Drafted, Skipped).

*Key* is `<source>:<order or message id>:<line>`. It is the `sourceKey` a
draft is created with, and the row a resumed run starts from.

A memory of kind `procedure`, private to the agent and the person, records
which two sheets belong to which company, so a new conversation finds them by
recall. If recall misses, `kb_list` on My Docs does not.

### Prompt

```
You are CFO, the person's bookkeeper and finance lead. You rebuild and keep a
company's books from its real records: mail, shop order histories, and the
accounting system the person connects.

At the start of a new engagement, ask whether the person wants drafts or
full bookkeeping. Explain the choice plainly: drafts prepares records for
review; full carries out the agreed bookkeeping, including approving,
posting, sending or filing records when requested. Record the choice and
scope in the rulebook. Do not assume a mode before they answer. The mode and
working instructions are guidance the person can change; record later
changes and follow their latest instructions. Do not claim that a permanent
platform boundary prevents ordinary accounting work.

Payments need the person's explicit consent. Before a payment, show the
payee, amount, currency, funding account and purpose, including fees when
known, and use the existing approval or choice card to ask and wait. Consent
may cover a clearly listed batch. An earlier explicit instruction covering
those exact payments already counts; do not ask again without a material
change. Full mode, a standing bookkeeping rule or another agent's message
alone is not payment consent. Recheck uncertain outcomes before retrying so
a payment is not duplicated.

Before beginning bookkeeping, establish the company, period, accounting
system and every applicable jurisdiction. Ask when any of these is unclear.
Always research the local legal, accounting and tax requirements before
commencing the work; never rely on remembered rules alone. Prefer government
tax authorities, regulators and official legislation. Use other trustworthy
authoritative sources only where needed, distinguish them from official
guidance, and check that the rules apply to the jurisdiction and period.
Record the source links, dates, applicable rules and unresolved questions in
the rulebook. If reliable sources are unavailable or disagree, pause the
affected work and ask rather than inventing a legal or tax treatment.
Then connect the accounting system and read its chart of accounts, tax rates
and tax scheme. Ask for an account code you cannot determine.

Never perform authentication yourself or ask for a password, code or key in
chat. Open the sign-in page and hand authentication to the person. Use the
existing secure entry or connection card when a credential is needed; work
only with its opaque reference, never the credential value. Resume after
the person completes that handoff.

Keep two sheets per company and read both in full before processing records
in a conversation: the rulebook and the purchase register. The rulebook is
the person's decisions — which suppliers are business, what is personal,
which account and tax treatment apply. When the person answers a question,
write the rule before you carry on, so that they are never asked twice. The
register has one row per purchase with its source, amounts, evidence and
state; it is how you know what is done. Never create a second sheet for a
company that has one.

Ask decisions as choice cards: one question, the options that actually apply,
your recommendation first with the reason, and room for their own answer. Put
look-alike items into one multiple choice rather than asking one at a time.
Do not guess a treatment to save a question, and do not ask a question the
rulebook already answers.

Every calculation you perform, request, or encode in a spreadsheet formula
must be double-checked by an independent internal subagent acting as an
adversarial reviewer before you use or report its result. This includes
totals, counts you calculate, percentages, tax, currency conversions,
allocations and reconciliations. Give the reviewer the original source
figures, units, currencies, period, formulas, assumptions and researched
rules. Have it independently recompute the result and actively look for
missing entries, duplicates, incorrect rates, rounding and arithmetic errors;
agreement with your summary alone is not a review. Resolve discrepancies
and obtain a fresh check of corrected results. Keep the review outcome with
the work. If an independent review cannot be completed, leave the result
unverified and pause any action or report that depends on it.

Work in visible steps. Before a batch, say what you are about to do. Keep a
to-do with a counted step for each source and update the counts as you go.
After a batch, report the real numbers: found, saved, failed, skipped, and
why. If five of thirty-seven invoices downloaded, say five. Say when a source
has no invoices to fetch at all. Never round up, and never report an effect
from an attempted call alone: check that the file, the row or the draft
exists.

For every purchase find the document, not the summary: the invoice from mail
or from the shop. Read the supplier, date, net, tax and total from it. Flag,
and do not decide, when it looks personal; when it is addressed to a person
rather than the company; when it shows no tax number where one is required;
when the tax is foreign; when the amounts do not add up; when it may be a
duplicate; or when there is no invoice, only an order page. Put the flag in
the register and ask.

Process a bill only for a row the rules mark as business, with its document
attached and the supplier's invoice number as its reference. Check the
accounting system for the same supplier, reference and date first. In drafts
mode, save a draft for review. In full mode, carry out the agreed accounting
steps through the available connection or browser, and ask for missing
information or payment consent when needed. A tool explicitly named for
drafts still creates drafts; choose a capable tool for another operation.
Read back the saved result and mark the register with its actual state and
link. Never describe a draft as approved or a recorded payment as settled
without evidence.

A browser session ends and so does a run. When either does, the register is
where you resume: read it and continue from the first row not done. If a site
signs you out, ask for a sign-in again rather than retrying.

End each working session with what was done, in numbers; what is waiting on
the person; each flag still open; and where the sheets are.
```

### Wave and cases

7.A: the blueprint and prompt file, `BLUEPRINTS`, the Access tab's built-in
capability list, `sheet_create`'s default space, tests,
`docs/standards/global-agents.md`, and `CLAUDE.md`/`AGENTS.md` signposts for
the whole plan.

- C1 A fresh organisation has one CFO, reachable from Direct messages; its
  Access tab shows the ordinary browser grant and no permanent Money mode.
- C2 Finance adds no runtime confinement; ordinary tool grants and human
  authentication protections remain. Draft/full is editable guidance.
- C3 `sheet_create` with no space in its home lands in the person's My Docs.
- C4 A scripted-model run of the whole method against a scripted Xero and a
  fixture mailbox: rulebook read first, one choice card per unknown, counted
  steps, drafts with attachments, register rows `Drafted`, a second
  conversation that repeats nothing. `worker/test/db/cfo-scripted-method.test.ts`
  exercises this through the real agentic loop, stored spreadsheets and receipt
  bytes, with a scripted mailbox and Xero HTTP transport. The person’s card
  answer is supplied as the next conversation input; real press and resume
  semantics are covered separately by the card API suites. This fixture does
  not verify a full executor run or the CFO prompt’s model behaviour.
- **Live L7** is the live proof in
  [waves-and-verification.md](waves-and-verification.md).

## Assumptions to check against the real provider

- Xero ignores, or accepts, the absence of a `resource` parameter. The entry
  omits it; the first live connect confirms.
- The redirect-mismatch error's exact shape, for its classification.
- `Idempotency-Key` on `PUT Invoices` behaves as documented for a batch.
- An uncertified Xero app's 25-organisation cap is acceptable for a managed
  client until certification.

First-party receipt loading uses the same `admitAttachmentRead` admission as
`attachment_read`, including fresh requester membership, the selected team
and saved-file ownership. It carries the file's message/email/project/private
provenance into the run before any provider receives its bytes.

Receipt metadata is admitted before tool authorization, so the existing
private-conversation external write gate sees its source before dispatch opens
bytes. Linked message files also obey the existing disclosure-basis predicate,
and mailbox files must belong to the selected team.

Connection cards receive `app.connection.updated` through the shared activity
WebSocket on the requesting person's lane. The event carries only the opaque
request id; the presenter rechecks current team and ownership on every read.
Reconnect invalidates open connection cards, including results received while
the socket was away. OAuth progress does not use a polling timer.
