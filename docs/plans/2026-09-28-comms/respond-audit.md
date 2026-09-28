# Respond.io workspace audit and integration map

Observed on 28 September 2026 in the user's signed-in KiloMayo workspace.
This is a read-only product audit, not a complete traffic, security or staff-performance analysis.
No messages were sent and no live configuration was changed.
Private customer identities and message bodies are deliberately excluded.

## Evidence vocabulary

- **Observed use:** conversation, campaign or other work records were visible.
- **Configured:** a connection or setting exists; successful current traffic is not established.
- **Available:** the catalog offers a capability; connection and use are not established.
- **Inactive:** the inspected control explicitly reports inactive, draft or stopped.
- **Not verified:** the audit did not establish the fact. This does not mean unused.

Counts describe one changing workspace snapshot. They are not capacity estimates or service targets.
Navigation, configuration and records were sampled; an interview or historical event export is still needed to explain why staff choose particular workflows.

## 1. The working interface and what the team appears to do

| Surface | Observed interface and records | Consequence for Nessie |
| --- | --- | --- |
| Global navigation | Dashboard, Inbox, Contacts, AI Agents, Broadcasts, Workflows, Reports, Settings | Give Clients its own coherent section menu; default to useful work in Inbox |
| Dashboard | Open, assigned and unassigned conversation totals; lifecycle counts; team roster and assignment load | Queue and staffing decisions matter; don't copy every metric into a new landing page |
| Inbox navigation | All, Mine, Collaborations, Unassigned, incoming calls, lifecycle views, CS team and custom Instagram/WhatsApp views | One inbox implementation with explicit saved filters for team, brand, account and lifecycle |
| Conversation list | Chats/calls, search, open/newest sorting, unreplied filter | Separate unread, needs-reply, waiting and overdue meanings |
| Conversation header | Customer/lifecycle, assignee, collaborators, search, snooze, call, close | Explicit ownership, handoff and visible active work |
| Timeline and composer | External replies, internal comments, summaries, AI Assist, snippets and exact sending account | One reusable conversation surface, clearly separated internal/external modes |
| Context panel | Contact details, calls, attachments, activity and HubSpot | Shared customer context with optional right panel and phone drill-in |
| Contacts | Contact fields and lifecycle support segmentation; custom Company is a text field | A company/contact relationship model must come from the selected CRM authority |
| Broadcasts | 26 records; recent product updates, incident notices and invitations; completed, draft and test records | Broadcast parity is required before retiring Respond, not an optional distant afterthought |
| Workflows | Two entries: one Draft, one Stopped, both trial/video oriented | Useful automation potential; no published active workflow was seen in this list |
| AI Agents | One support agent, Inactive and Unreviewed | Autonomous Respond agent handling was not active in the inspected configuration |
| Reports | Lifecycle, Calls, Conversations, Responses, Resolutions, Messages, Contacts, Assignments, Leaderboard, Users, Broadcasts | Reuse Nessie dashboards with trustworthy definitions and entitled drill-through |

At the snapshot, open conversations moved from 147 to 148; about 104 were assigned and 43–44 unassigned.
The lifecycle dashboard showed New trial, Onboarding, Churn risk and Customer; these describe relationships, not individual support work.
The list included old test/verification/newsletter email records, so raw open totals cannot be interpreted as a current service backlog.

A sampled support history contained several separate operational issues, multiple human responders, technical escalation and automated closure/summary activity.
That supports separating the customer, provider message stream, work topic and durable ticket.
It does not establish how often the team switches ownership or whether its response targets are met.
Some timeline entries showed Unsupported Message while other media rendered; migration must verify message/attachment fidelity rather than assume lossless history.

Conversation settings had **auto-close after one day of inactivity** and **automatic closing notes** enabled.
Closing categories cover payments, billing, POS/platform questions and incidents, onboarding, subscription and feature feedback.
Nessie should distinguish closing an idle conversation from resolving the customer's outstanding ticket.

## 2. Existing channel accounts

| Account | Respond provider | Evidence | Planned treatment |
| --- | --- | --- | --- |
| Support WhatsApp | WhatsApp Business Platform (API) | Configured; support conversation activity observed | First production messaging adapter and migration lane |
| Testing phone number | WhatsApp Business Platform (API) | Configured test entry | Useful possible pilot, subject to provider/account suitability |
| Help email | Email | Configured; email history visible | Shared support-email ingestion and reply lane; retain existing live mailbox reader |
| KiloKetchup Instagram | Instagram | Configured; corresponding inbox view | Separate account/brand routing within the same Inbox |
| KiloMayo Instagram | Instagram | Configured; corresponding inbox view | Separate account/brand routing within the same Inbox |

Each WhatsApp row has its own template doorway. Numbers, templates, health, access and sending identity belong to the account, not to one global WhatsApp toggle.
Configured accounts have not all been delivery-tested in this audit.

## 3. Add Channel: complete visible catalog

The Add Channel page offered All, Business Messaging, Calls, SMS, Email and Live Chat categories.
These entries describe Respond availability. They do not describe Nessie's current connector support.

| Category | Available entries | Recommended Nessie sequence |
| --- | --- | --- |
| Business messaging | WhatsApp Business Platform (API); TikTok (beta); Facebook Messenger; Instagram; Telegram Bot; Viber Bot; LINE official account; WeChat official account; WhatsApp Cloud API; Custom Channel | WhatsApp and both Instagram identities first; subsequent adapters chosen from actual customer demand |
| Calls | Telnyx (VoIP and SMS); WhatsApp Business Platform (API); Facebook Messenger | Treat real-time calling as its own capability slice; existing Nessie internal calling does not provide these transports |
| SMS | Twilio; MessageBird/Bird; Vonage; Custom Channel (SMS); Telnyx | Add when a client needs SMS, reusing account, ingestion and dispatch contracts |
| Email | Google Workspace; Gmail; Yahoo; Microsoft 365 and Outlook; Other Email (SMTP) | Gmail/shared SMTP-IMAP foundations first; Microsoft send/read UI requires additional work |
| Live chat | Website Chat; Custom Channel (Live Chat) | Useful later for owned-site acquisition/support; needs its own visitor identity and handoff contract |

The same provider may appear in more than one category because capabilities differ.
Do not turn catalog labels into separate hardcoded inbox implementations.
Provider setup, app review, permissions, template rules, media limits and regional availability must be verified at implementation time.

## 4. Integrations: including the bottom of the page

The Browse catalog was read through accessibility content and then visually scrolled to the bottom.
The bottom section, **Other tools you can explore**, contains Google Sheets, SDK and Model Context Protocol (MCP).

| Group | Entry | Inspected state | How it fits Clients |
| --- | --- | --- | --- |
| CRM | HubSpot | Connected | Existing dependency; selectable external customer authority with explicit field mapping |
| CRM | Salesforce | Available; Upgrade marker | Later external CRM adapter behind the same customer contract |
| Scheduling | Cal.com | Available; New marker | Booking links, appointment context and event links |
| Scheduling | Calendly | Available; New marker | Same appointment contract; don't build provider-specific customer screens |
| Scheduling | Google Calendar | Available; New marker | Reuse Nessie's authorized live calendar tools, add contextual UI as needed |
| Automation | n8n | Available | Optional integration for customer workflows and migration/QA |
| Automation | Make | Connected | Inventory scenarios before replacement; potential active routing/sync dependency |
| Automation | Zapier | Connected | Inventory Zaps and side effects before cutover |
| Ads & conversions | Meta Business accounts | Manage button; no Connected badge seen | Acquisition attribution and permitted conversion feedback; connection state unverified |
| Ads & conversions | TikTok ads accounts | Manage button; no Connected badge seen | Same distinction between acquisition attribution and message transport |
| Developer tools | Webhooks | Connect | Potential migration/live event feed; plan entitlement must be checked |
| Developer tools | Developer API | Connected | Existing automation and historical import surface; token contents were not opened |
| Developer tools | Dialogflow | Connect | Optional external bot service; don't require it for Nessie's own agent engine |
| Other tools | Google Sheets | Workflow append-row integration listed | Export/workflow action; not the authoritative customer store |
| Other tools | SDK | Listed documentation/tool entry | Developer implementation aid, not a new customer-facing channel |
| Other tools | MCP | Listed documentation/tool entry | Optional authorized tool access; catalog presence grants no agent permissions |

Only HubSpot, Make, Zapier and Developer API were explicitly marked Connected.
That is not proof their automation is currently executing successfully.
No connected status is inferred from a Manage button alone.

Nessie's integration catalog should distinguish a connected credential, a supported action, operational health and proposed work.
It must also include **DeepCRM**, the user's existing parallel headless CRM, even though Respond does not list it.
For clients choosing the product-owned CRM experience, DeepCRM should own customer records behind Nessie's UI; HubSpot and future external adapters remain alternative authorities.

## 5. Snippets, AI Assist and current knowledge

- **46 snippets** were configured. The first 25 rows were inspected, not every complete snippet body.
- Topics include POS/device/printer/network troubleshooting, inventory/product changes, staff workflows and links to help documentation.
- **Use Snippets as a Knowledge Source was enabled** in AI Assist.
- **Reply Outside of Added Knowledge Sources was disabled**.
- Four knowledge sources had Completed status: two product-support files, a vouchers file and a website contact page.
- Two product sources shared a filename but differed in display name, size and date; overlap/version review is warranted, but exact duplication is not established.
- A custom contact field named Draft response exists; this hints at automation but does not establish what populates it.

The user's decision is to embed all snippets so LLMs can generate automatic replies.
Import the complete 46-item corpus, preserve titles/topics/files/source IDs, and retain readable canonical source content alongside vectors.
Index the approved supporting documents too; a snippet's link is not permission to crawl an unlimited external site.
Apply scoped hybrid retrieval, incremental reindexing, source/version citations and conflict/staleness handling.
Use model judgment for meaning and language; do not replace retrieval with trigger-word routing.
Validate Czech/Slovak/English, informal language and misspellings in realistic reply scenarios.

An internal snippet is distinct from a provider-approved WhatsApp message template.
Embedding a snippet does not make it eligible for an outbound provider template send.

## 6. What appears underused, and what remains unknown

| Evidence | Opportunity | What must not be inferred |
| --- | --- | --- |
| Support AI Agent inactive/unreviewed | Grounded automatic reply pilot with human takeover | No AI is used anywhere; AI Assist and automated summaries were configured |
| Both listed workflows not active | Build routing, after-hours, onboarding and follow-up policies | No automation runs; Make/Zapier/API are connected |
| Knowledge corpus small and possible version overlap | Grow versioned documentation from permitted staff answers | More documents automatically improve answer quality |
| Many old/open records | Separate needs-reply queues, waiting states and archive hygiene | All open rows are overdue customer issues |
| Several topics share one support history | Split operational matters and link existing tickets | Every new message needs a new case |
| Ads, calls, scheduling and other catalog entries available | Demand-led expansion with contextual entry points | These are definitely unused; configuration/traffic was not audited fully |
| Report screen showed striking conversion/duration values | Define and verify metric semantics before reuse | The team has achieved those business outcomes |

## 7. Further discovery before migration

Record the owner, scope, trigger, writes, secrets location and failure handling for each existing Make/Zapier/API integration without copying credentials.
Sample full exported conversations with notes, media, assignment changes, merges, closing notes, call records and campaign replies.
Verify which staff actions happen in Respond versus HubSpot or external automation.
Review actual call usage, growth widgets, all saved segments, full snippet content and CRM mappings; these were not comprehensively inspected.
Ask the team to walk through one onboarding, one support escalation and one campaign workflow before finalizing detailed parity criteria.

## 8. Reference documentation

Product documentation supports capability interpretation; the live account observations above establish this workspace's inspected state.

- [Respond Inbox](https://respond.io/help/inbox) and [team collaboration](https://respond.io/help/inbox/collaborating-with-your-team-in-inbox).
- [AI Agents setup](https://respond.io/help/ai-agents/getting-started-with-ai-agents).
- [Data export](https://respond.io/help/workspace-settings/data-export) and [Developer API](https://respond.io/help/integrations/developer-api).
- [Webhooks](https://respond.io/help/integrations/webhooks): verify plan entitlement before designing live migration feeds.
- [WhatsApp coexistence](https://respond.io/help/whatsapp/whatsapp-coexistence): coexistence and historical portability are different capabilities.
- Detailed migration qualifications and additional official sources are in [Delivery](delivery.md).
