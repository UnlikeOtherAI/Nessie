# Capability matrix

Part of [Nessie Embedded](overview.md). The request was to configure "all the
different tools and functionality that we've got in the system" for
customers. This chapter goes through everything Nessie has and says, for a
hired agent in a merchant's team: may it hold this, how is it switched, what
does the merchant see, and when.

## How a capability is switched for a hire

Three gates, in this order. None is new machinery.

1. **The programme decides whether a tool exists for hires at all.** Every
   builtin declares it. `BuiltinToolDefinition` gains a required field,
   `embedded: 'core' | 'optional' | 'unavailable'`, beside the required
   `category`, with the same test that fails when a tool omits it. No surface
   infers availability from an id or a category — "a tool declares where it
   belongs; no surface guesses" (`docs/standards/tool-categories.md`). For an
   agent with `embedHireId`, `resolveAgentTools` omits every `unavailable`
   tool whatever its policy says: the schema leaves it out, the model is
   never offered it and then denied.
2. **The offer decides which of the rest this employee has**, through the
   ordinary policy: builtins are on unless switched off, explicit-grant tools
   and connector tools are off unless granted. The offer editor's Tools &
   access tab is `loadAgentToolCatalog` rendered by the `ToolPicker`.
3. **Lower layers narrow.** A listing, a partner's policy for one merchant,
   and the merchant can each switch off; none can add
   ([offers-and-hiring.md](offers-and-hiring.md) → "Four layers").

So "configure any of our tools" has a precise meaning: any tool the
programme has opened can be switched per offer, per partner and per
merchant, in the Console. Whether a tool is opened at all is the first
gate, and it is code, on purpose — the question it answers is "is this safe
for an agent working for a business that did not build it?", and that
should not be a setting.

Status words used below:

- **Core** — in the first offers.
- **Optional** — an offer may switch it on; nothing else is needed.
- **Later** — needs a sidebar surface or other work named in the row.
- **Not offered** — with the reason.

## Tool categories

The 21 categories of `TOOL_CATEGORIES`
(`packages/schemas/src/tool-categories.ts`), in that file's order.

| Category | What a hired agent would use it for | Status | Switch and grant | What the merchant sees |
|---|---|---|---|---|
| `conversation` | Reply, react, post cards, look up earlier conversation (`card_post`, `react`, `message_search`, `history_lookup`) | Core | On by default. `send_message` (explicit) is unavailable — a hire speaks only where it was spoken to or reports. `nessie_link` is unavailable until links resolve to sidebar routes | The chat itself |
| `channels` | Create and manage rooms | Not offered | The sidebar has conversations with employees, not channels | — |
| `knowledge` | Read its know-how, write reports and notes (`kb_search`, `kb_page_read`, `kb_document_compose`, `kb_document_edit`) | Core | On by default; the agent's Documents home only. `kb_publish_request` keeps its approval | Reports arrive as messages with a file; a document reader in the sidebar is Later |
| `files` | Read receipts, invoices, statements (`attachment_read`, `document_read`, `attachment_upload`) | Core | On by default | "Read files you send it" |
| `spreadsheets` | Build a workbook — a VAT summary, a reconciliation (`sheet_*`) | Optional | On by default where the offer wants it | A download of the exported workbook; the in-sidebar viewer is Later |
| `web` | Look something up (`web_search`, `web_fetch`) | Optional | Off for any hire that reads a partner's system unless the offer lists the hosts it may fetch from (`web.allowedHosts`), which the dispatcher enforces. `http_fetch` is unavailable: it is a generic request tool whose credential is a model argument, and a hire reaches systems only through reviewed connections | "Search the web" when on; metered |
| `browser` | Work a website | In two parts | **The partner's pages** — the new page grant, phase 4, only in a member's own live conversation ([bridge.md](bridge.md)). **Cloud browser** — the existing explicit `browser_open` grant, later, needs a browser connection the merchant does not have to bring | "Read the pages you have open while it is working with you"; "Use a browser in the cloud signed in as your business" |
| `email-calendar` | A person's own Google mail and calendar, a connected mailbox (`gmail_*`, `calendar_*`, `mailbox_*`) | Later | Explicit grants plus the person's Google consent and the send-approval machinery; needs the consent flow reachable from the sidebar | — |
| `agent-mailbox` | Receive forwarded invoices at its own address | Later | Two things are missing today: no agent path reads an email attachment (`email_read` renders text bodies), and a reply built from hosted mail is withheld from every reader outside that mailbox's own thread — so a report fed by forwarded invoices would be unreadable where it is posted. Both are named work in `docs/standards/agent-email.md` and the disclosure standard | — |
| `clients` | Answer the merchant's own customers | Not offered | Clients is its own surface with its own channels and rules; an embedded customer-service employee is a separate design | — |
| `social` | Reply to public comments | Not offered | Same reason | — |
| `calls` | Start a call or a meeting link | Not offered | Both builtins are Personal-Assistant-only | — |
| `scheduling` | Its own reminders and follow-ups (`schedule_task`, `check_back_in`) | Core | On by default. Routines the offer ships are triggers, not these tools | "Works weekdays 23:30"; the Work tab's routines |
| `todos` | Work a checklist — month-end close (`todo_start`, `todo_step_update`) | Core | Needs `todosEnabled`, set from the offer. `todo_template_propose` is Optional | Checklist progress in the Work tab |
| `projects` | Keep the task list a manager reads (`ticket_*`) | Later (phase 2) | Each hire has its own project (also its budget scope — see [billing-and-metering.md](billing-and-metering.md)); the Work tab is that project's default board, and the hire is bound to its channel so the project-delegated tools apply. Board administration tools stay unavailable | The Work tab |
| `agents` | Delegate to its own specialists (`agent_specialist_delegate`, `delegate`, `spawn_subtask`) | Core for multi-agent offers | Specialist rosters come from the offer. The Designer's verbs, `agent_handoff` and `agent_peer_delegate` are unavailable | Assistants listed under the employee |
| `apps` | The partner's system; the merchant's accounting package | Core | Partner-system tools are registry rows granted at hire ([api-connections.md](api-connections.md)). App Store apps an offer lists are Optional: the agent offers `app_connect_request`, an owner or admin connects in a pop-up from a card that lists the tools the employee will get, and those grants are written as that person, then. `connector_*` setup verbs are Personal-Assistant-only and stay so | "Read sales, payments…"; a connect card for Xero |
| `executors` | Run things on a person's computer | Not offered | A merchant has paired no machine and the sidebar is not where one is paired | — |
| `dashboards` | Build and keep a live dashboard | Later | Needs the dashboard rendered in the sidebar or placed in the partner's page | — |
| `workflows` | Install and run workflow templates | Not offered | An offer ships routines and checklists; workflow templates are organisation-local and have no merchant surface | — |
| `team` | People and team administration | Not offered | Who works at a business is the business's to say: an owner invites colleagues from the sidebar's Team tab, through UOA | — |

## Platform capabilities that are not tool categories

| Capability | For a hire | Status | Configured where |
|---|---|---|---|
| Model choice | A level on the five-level ladder, never a model name | Core | Offer → Limits; a listing may move within the offer's range |
| Reasoning effort | `Agent.effort` | Core | Offer → Limits |
| Run limits | `Agent.runLimits` as the private backstop; `defaultRunCreditCap` as the customer-facing cap | Core | Offer sets a ceiling; every lower layer may lower |
| Approval gates | Structural gates always ask; the offer's policy adds per-class asks | Core | Offer → Asking first |
| Agent cards | The closed block vocabulary, including `secret` blocks for a credential and `diagram` | Core | Always on (`card_post`) |
| Multiple conversations with one agent | Isolated contexts per topic | Core | The sidebar's "New conversation" |
| Core documents and know-how | `AGENTS.md`, `personality.md`, procedures | Core | Offer → Know-how |
| House notes | A merchant's own facts and preferences, as an overlay | Core | Sidebar → Team → the hire |
| Memory (remember.ninja) | What the agent learned, read as the person asking | Optional, off by default | Offer → Limits; needs the memory service configured; the gate is unchanged |
| Disclosure boundaries | What the agent read decides who may read its answer | Always on | Not configurable |
| Audit trail | Every tool call and decision | Always on | Merchant sees Activity per hire |
| Scheduled and event triggers | Routines | Core | Offer → Routines |
| Document triggers | Wake when a document changes | Later | Needs documents a merchant edits |
| Ticket triggers | Wake when a ticket moves | Later (with the Work tab) | Offer → Routines |
| Inbound webhook triggers | — | Not offered | Partners post declared events and tasks to `/api/partner/v1` instead |
| Partner events and tasks | A declared, limited, confined wake from the partner's system | Core (phase 3) | A new event source, beside Nessie's open and catalogue events ([partner-api.md](partner-api.md) → "Events in") |
| Alerts | Durable `UserAlert` rows and push | Core | The launcher's count; the partner's `attention.changed` webhook for its own badge; Nessie's own alerts for a member who also uses the full product |
| Task sets (batch jobs) | "Process these 400 receipts" | Later | A natural second offer feature; needs a sidebar surface for a batch |
| DeepWater research | Agreed research briefs | Later | The explicit bundle plus team enablement per merchant |
| Voice | Talk to the employee | Later | `voiceName` and `speakingStyle` exist on the agent; calling is Personal-Assistant-only today |
| Personal AI plans | A person's own subscription funds their agents | Not offered | A hire is funded by its plan; packages drop the subscription by design |
| Local Ollama agents | Owner-host-only models | Not offered | No host |
| DeepCRM tools | The team's CRM | Not offered | Tied to the Clients CRM choice |
| Paired agents (Nessie as an MCP server) | An outside agent reaching boards and documents | Not offered to merchants | The partner's integration surface is the API |
| Translation | Replies follow the person's language | Always on | The model infers it; the session's locale only sets the sidebar's own strings |

## Tools this plan adds

| Tool | Category | Grant | Chapter |
|---|---|---|---|
| `page_observe`, `page_act`, `page_fill`, `page_extract` | `browser` | Explicit; one key, `page_observe`, covers the four | [bridge.md](bridge.md) |
| `site_map_read`, `site_map_propose` | `browser` | Follows the page grant; `site_map_propose` writes a draft only | [site-learning.md](site-learning.md) |
| `site_map_draft_write`, `site_map_present` | `browser` | Held only by the explorer, in a demonstration account | [site-learning.md](site-learning.md) |
| One row per reviewed API operation | `apps` | Explicit, fingerprint-bound, granted at hire | [api-connections.md](api-connections.md) |
| The discovery agent's tools (`api_source_ingest`, `api_source_probe`, `api_catalogue_read`, `api_operation_draft`, `api_operation_test`, `api_connection_present`) | `apps` | Held only by the discovery blueprint, in the Console | [api-connections.md](api-connections.md) |

Each declares its category and its `embedded` value like every other
builtin, and each read feeds the `ConsumedSourceSink` in the change that adds
it — an empty basis means unrestricted, so a read that forgets the sink
publishes to everyone (`docs/standards/disclosure-boundaries.md`).

## What "Core" amounts to

The first offer — a bookkeeper — needs only this: conversation and cards,
files, its know-how documents, a spreadsheet to hand back, a checklist,
routines, approvals, and the partner's system through one reviewed
connection. Seven of the twenty-one categories are not opened, and each row
above says why. Everything in that list exists in Nessie today except the
connection and the surface the member talks through. That is the honest size
of the first phases: the agent is not the new part.
