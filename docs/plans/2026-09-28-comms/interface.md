# Comms interface and navigation

Status: proposed product design; no capability in this document is a shipping claim.
This chapter defines the working surfaces, their doorways and their connections.
The evidence inventory and delivery plan determine which integrations are ready.
Customer names, addresses, telephone numbers and message contents are omitted.

## 1. The section people enter

Use **Communication** as the full title and **Comms** on compact navigation.
Comms owns customer-facing conversations; the existing Channels section keeps internal rooms and agent conversations.
An external communication channel means a connected business account or number, not an internal Nessie Channel.
The first visit to /comms opens the Inbox, with an explicit, visible view selection.
Subsequent section switches restore the last Comms screen, filters, selection and draft through the existing navigation ledger.
A dashboard is available in Reports; it is not the compulsory landing page before somebody can answer a customer.

The Comms menu uses three groups rather than presenting every capability at equal weight:

| Group | Item | What a person decides here |
| --- | --- | --- |
| Work | Inbox | Which conversation needs attention, and who will answer? |
| Work | Customers | Who is this customer, what matters are open, and who supports them? |
| Work | Mailboxes | Which entitled live mailbox do I want to read or write from? |
| Work | Broadcasts | Which permitted audience should receive this campaign, through which channel? |
| Improve | Knowledge | Which proven answers or procedures should agents and staff reuse? |
| Improve | Automations | Which routing, assistance and follow-up behavior should run? |
| Improve | Reports | Where is service or sales work waiting, failing or improving? |
| Manage | Channels & numbers | Which external accounts are connected and what can each do? |
| Manage | Integrations | Which CRM, scheduling, automation and data services support this team's work? |

Inbox expands to Mine, Unassigned, All, Collaborating, Team work and saved views.
Named team, brand and channel views are filters over that same Inbox implementation.
Routing, business hours and Comms permissions sit under management; personal account management remains in Your settings.
Broadcasts is a first-class Work destination because the inspected workspace contains 26 records, including several recent campaigns.
That observation justifies a delivery lane; it does not establish that every campaign type was used or succeeded.
Knowledge explicitly offers **Reply guidance & snippets**: the inspected workspace's 46 configured snippets are a useful corpus for automatic agent replies, not merely a manual text picker.
Templates and snippets are reusable assets, reached from Knowledge, composers and Broadcasts through one editor.

## 2. Layout on desktop, tablet and phone

Desktop uses the existing global rail, a Comms menu, a conversation list and a reader.
Customer context is an optional right-hand panel rather than a mandatory fifth narrow column.
The menu can collapse when the conversation needs room; the selected view remains visible above the list.
The reader header owns assignment and state; the composer owns the exact outbound identity and reply action.
Every scrolling region has one owner; shell containers do not become additional competing scrollers.
Tablet uses the existing native dock or web navigation and the same responsive workspace components.
Collapse the optional context panel and section menu before compromising the conversation reader.
Phone presents list, conversation and customer/work details as successive framework screens.
Its Comms menu opens from the shared header/menu system; its root is a useful conversation list, not a directory screen.
The fixed composer respects keyboard, safe-area and native-dock clearance published by the existing shell contract.
Back restores the previous list or conversation position; browser Back and Android Back use the same resolver.

The existing native bar contains Channels, Projects, Knowledge, Admin and Search.
Adding Comms requires a native release as well as the hosted interface change.
The user has not approved replacing Admin or Search; no removal is assumed here.
The native prototype must compare six-destination behavior with a five-tab option and an explicit secondary doorway.
Do not promise six always-visible phone icons before checking the installed tab library on actual target platforms.
During rollout, the shared account menu supplies a Comms doorway that older shells can reach without a new tab.
Native capability negotiation must prevent an unknown Comms section from leaving old tab selection or chrome stale.

## 3. Route ownership and useful doorways

All routes, page types, parents, depth and linkable state extend the existing surface registry.
No separate router, history stack, custom modal navigation or copied Back implementation is introduced.

| Home | In-context doorway | Registry and layout intent |
| --- | --- | --- |
| /comms | Global Comms rail/tab, legacy-shell account menu | Root Inbox; contextualList false |
| /comms/conversations/:id | Inbox row, customer history, alert, linked ticket | Detail; selected reader on split, pushed screen on phone |
| /comms/conversations/:id/client | Conversation customer header | Nested customer context; inline where space permits |
| /comms/customers | Comms menu and customer search | Directory with explicit filters |
| /comms/customers/:id | Directory row, conversation identity | Customer detail with shared TabBar sections |
| /mail | Comms Mailboxes and existing account/card links | Existing live-mail chooser; section ownership moves to Comms |
| /comms/broadcasts | Comms menu and customer segment action | Campaign list with draft/scheduled/completed filters |
| /comms/broadcasts/:id | Campaign row, delivery issue or report | Campaign detail; immutable sent content and delivery record |
| /comms/broadcasts/new | New broadcast, saved audience | Compose Flow through the existing framework |
| /comms/knowledge | Comms menu, staff answer action | Scoped existing knowledge surface plus learning candidates |
| /comms/automations | Comms menu, routing explanation | Scoped configuration backed by existing automation infrastructure |
| /comms/reports | Comms menu, queue metric | Existing dashboard capability scoped to Comms data |
| /comms/accounts | Channels & numbers menu, sender health warning | Entitled channel-account catalog |
| /comms/accounts/:id | Catalog row, receiving/sending account badge | Account capability, health, routing and management detail |
| /comms/integrations | Integrations menu, CRM/scheduling/tool doorway | Capability catalog and canonical connection management |

Keep the existing /mail account, thread and compose addresses valid; do not build a second mail reader under /comms/mail.
Existing agent-owned hosted mailboxes retain their own surface and authorization; offer relevant doorways rather than copy them.
Account configuration links reach the canonical personal or shared account controls with origin-aware Back.
Registry-declared URL state carries view, filter, sort and selected section, not reply text or customer message content.
Source links from documents, tasks and reports identify the exact entitled conversation or message when available.

## 4. Inbox: what staff see and do

The list unit is an actionable customer conversation or topic, not a raw provider stream and not a customer-wide case.
One customer can have several concurrent matters; a WhatsApp stream may carry several topics over time.
A provider thread or stream is transport evidence linked to the work conversation; identities must not be conflated.
Splitting or linking matters is an explicit staff action, with agent suggestions available for review.
Preserve provider ordering, thread references and received-through account when rendering linked messages.
Do not merge unrelated matters by matching subject wording or by assuming one active topic per telephone number.

| Control or row element | Decision or action it supports |
| --- | --- |
| Mine / Unassigned / All / Collaborating | Select responsibility or participation scope within the caller's entitlements |
| Saved view | Reopen a named team, brand, account or service view with visible criteria |
| Search | Find permitted conversations, customers or message references without widening access |
| Customer identity and topic | Distinguish the person from the particular matter being handled |
| Receiving account badge | Know which business identity the customer contacted |
| Reply owner | Know who is accountable for the next response |
| Needs reply / Waiting / Follow-up / Resolved | Decide which next action is appropriate |
| Latest relevant message and time | Choose what to open next without an unread-count wall |
| Due or overdue indicator | Prioritize against a named response/follow-up obligation |
| Agent working indicator | See a currently running action, with a link to its visible activity |

All means all conversations this caller may read; team and project scope are explicit filters, never ambient session defaults.
Unread, needs reply and overdue are separate facts; the interface must not use one count as a substitute for another.
View counts follow exactly the permissions and criteria of the corresponding list.
Loading, no conversations, no access, disconnected account and failed refresh are distinct states with a relevant next action.
An empty permitted queue says why it is empty; it must not suggest connecting an account when the real issue is a filter.
Bulk actions are limited to selected entitled conversations and show the exact change before it is committed.

## 5. Conversation: reply, collaborate and hand off

The header shows customer, topic, receiving account, current reply owner and conversation state.
Claim, assign and handoff are explicit actions; merely opening a conversation never takes ownership.
The timeline separates external messages, internal notes, assignment/state events and agent activity visually and semantically.
Staff can inspect original timestamps, delivery status and attachments without exposing technical identifiers as the default UI.
Reply and Internal note are an unmistakable shared composer mode switch; notes never enter the outbound queue.
The Reply composer names the recipient, outbound account/number and any provider restriction before Send.
Channel switching is deliberate and preserves which identity will send; it does not silently reroute failed messages.
Email replies retain subject, recipient and structural threading controls appropriate to email.
WhatsApp replies expose the applicable session/template state and available approved template choices.
Unsupported attachment types, unavailable transport actions and account failures are explained beside the blocked action.

Agent suggestions appear as editable drafts with evidence links in assist mode; authorized automatic mode can send without a human approving each reply.
Conversation headers show the active mode, assigned agent and current work, with a direct **Take over** control.
Take over suspends automatic response work and blocks un-dispatched sends; a send already accepted by the provider cannot be recalled, and that race is shown explicitly in delivery activity.
An automatic reply can expose the guidance and sources it used to entitled staff without putting internal evidence into the customer message.
The existing send/approval contract remains authoritative for each transport and agent, including connected-mail constraints.
Approvals are cards in the relevant conversation or the authorized approver's Personal Assistant conversation.
There is no approvals Inbox and no permission implied merely by pressing an agent-generated card.
Resolve records the conversation outcome; snooze/follow-up names when or what should bring it back.
A new incoming message reopens or alerts according to an explicit policy, preserving the earlier resolution history.
Handoff lets the sender add a concise internal note and names the receiving person, team or configured agent.
The recipient sees the same conversation and sources rather than a summary that becomes a disconnected copy.
The activity view distinguishes proposed, running, awaiting approval, completed, failed and cancelled agent actions.

## 6. Team work and collision visibility

Team work is an Inbox view and contextual supervisor doorway, not a separate employee-monitoring product.
Show assigned open conversations, unassigned work, waiting work and service obligations for the entitled operational scope.
Roster identity and membership come from the existing UOA-backed directory; Comms does not create a second staff roster.
Availability, conversation ownership, viewing, typing and agent execution are different signals with different labels.
Viewing presence is ephemeral and expires; it is not evidence that someone accepted responsibility.
Typing is a short-lived presence signal, not a durable assignment or a guarantee that a reply will arrive.
The authoritative assignment is server-owned and changes atomically with a visible handoff event.
If another operator claims a conversation, the current reader immediately sees the new owner and can choose a handoff.
Human and agent send attempts share duplicate-send protection and a visible result; ambiguous delivery is not silently retried.
An agent run carries its conversation, current task and accountable authorization context, with a reachable run detail.
Supervisors may rebalance work they may manage; dashboard visibility alone does not grant reassignment authority.
Show workload to support a staffing decision; do not expose owner-only tokens, infrastructure telemetry or customer billing here.

## 7. Customers and linked work

Customer detail shows external customer identity, contact endpoints, organization/company where relevant, relationship owner and assigned agents.
The directory is a relationship view; the Inbox remains the work queue.
Each tenant can use the product-owned DeepCRM headless service or an external CRM as customer-record authority; both use the same native Nessie Customers interface.
An authorized tenant administrator selects and configures the mode through Integrations, including account, mapping and intended visibility.
Native mode reads and edits customers through the existing DeepCRM project, not a new Nessie customer database; external mode similarly retains stable links rather than competing authoritative profiles.
External fields show their source, freshness and supported edit destination; editable fields write through the CRM contract under the caller's authority.
An unavailable CRM shows stale/unavailable data honestly and does not silently switch to a locally editable customer copy.
Nessie-specific conversation links, assignments and work references remain reachable in either mode.
Sections use the shared TabBar: Overview, Conversations, Linked work, Documents and Activity where each has useful content.
Lifecycle is a customer relationship field, such as lead or active customer; it is not the resolution state of every conversation.
Changing a lifecycle stage leaves independent open conversations and tickets open unless a separately configured action says otherwise.
Contact matching and proposed merges must show evidence and allow correction; no silent customer merge across teams or brands.
Endpoint verification, opted-out states and sending restrictions stay visible where a reply or campaign audience depends on them.

| Responsibility | Meaning and owning surface |
| --- | --- |
| Conversation assignee | Owns the next response; set in the conversation header |
| Customer owner | Owns the relationship; set in customer detail |
| Assigned customer agent | Provides configured ongoing assistance; set in customer detail |
| Task assignee | Owns completion of durable work; set in the existing Task surface |

Assign agent chooses an existing eligible Nessie agent; its Configure action opens the existing Agent Designer with origin-aware Back.
No second agent editor, agent identity or tool-policy UI is built into customer detail.
The customer binding defines purpose and context, but does not by itself grant mailbox access or autonomous sending authority.
Open agent work links to existing run/activity surfaces; Pause or change authority uses their existing policy controls.
Link work selects an entitled existing Task; Create ticket invokes the existing project/board/task flow.
An inbox may remember an explicit default project and board, but must not silently create one to simulate a case system.
Several conversations can relate to one task, and one conversation can have multiple linked tasks for separate matters.
Conversation resolution and task completion remain separate actions with useful prompts, not hidden state synchronization.
Do not introduce a parallel Case entity or Cases menu unless a later documented requirement cannot fit the existing Task model.

## 8. Mailboxes and external channel accounts

Mailboxes opens the existing live account chooser, account reader and composer through their existing URLs.
Personal connected mail stays private; appearing beside shared Comms does not enroll it into team ingestion or a shared archive.
Sharing or enrolling a mailbox is an explicit product decision with its own data and authorization contract.
The provider remains authoritative for the existing connected-mail surface; hosted agent mail remains a separate storage model.
Customers, conversations and agents may link to permitted mail references without copying private message bodies into shared metadata.

The Channels & numbers catalog separates connection facts from implemented capabilities and planned work:

| Label | What it means |
| --- | --- |
| Connected | A configured account/number exists and its health can be checked |
| Ready for Inbox | Receive, read and reply capabilities required by the current Inbox are implemented and authorized |
| Limited | Some named actions work; the UI states exactly which actions are unavailable |
| Needs attention | Reauthorization, permission or transport health prevents a normally supported action |
| Planned | A researched/requested connector has no usable shipped path; no misleading Connect action |

Each row names provider, human account label, personal/shared scope and relevant capabilities.
Capability chips answer actions such as receive messages, reply, attachments, templates or broadcasts; avoid decorative provider inventories.
Account detail shows inbound routing, sender identities, access, agent grants, webhook/sync health and recent actionable failures.
Connect, reconnect, test and disconnect reuse canonical connection controls and their existing authorization.
Multiple WhatsApp numbers or email accounts are separate connection records, not separate hardcoded Inbox implementations.
The plan must label Gmail/SMTP-IMAP live mail separately from observation connectors and any planned shared-inbox adapters.
Microsoft observations, for example, do not prove that an Outlook review/send surface already exists.

Integrations has its own catalog view, separate from message accounts, while sharing canonical account controls.
Respond's observed Connected badges for HubSpot, Make, Zapier and API are audit evidence, not proof that their mappings or live traffic work, nor that Nessie already implements them.
Each catalog entry separately identifies observed Respond configuration, implemented Nessie actions, current connection and planned work.
The catalog covers the following groups without promising every adapter in the first release:

| Integration group | Entries and contextual doorways |
| --- | --- |
| Customer records | Native Nessie experience backed by DeepCRM, HubSpot, Salesforce; opened from customer source/edit controls |
| Scheduling | Cal.com, Calendly, Google Calendar; opened from appointment and availability actions |
| Workflow automation | n8n, Make, Zapier; opened from automation setup and delivery history |
| Acquisition | Meta and TikTok ads; opened from conversation acquisition context and campaign reporting |
| Programmability | Webhooks, API, Dialogflow; opened from authorized integration configuration |
| Data and agent tools | Google Sheets, SDK and MCP; opened from workflows and existing tool configuration |

Listings distinguish availability and paid-plan restrictions; a catalog listing or upgrade prompt is not evidence of a connected integration.

## 9. Broadcasts and reusable content

Broadcasts lists drafts, scheduled campaigns and sent records with channel, audience, schedule and useful delivery outcomes.
New broadcast starts with an entitled channel/account and permitted audience, then a template or free-form content where supported.
Audience preview exposes criteria, recipient estimate, exclusions and suppression/consent constraints before scheduling or sending.
Do not imply that an email marketing opt-in authorizes WhatsApp delivery or that one number can send for another.
Preview uses representative synthetic substitutions until a permitted recipient preview is explicitly requested.
Test send, schedule and launch are separate actions with clear recipients and identities; an agent draft cannot itself launch a campaign.
The sent record preserves the actual content/template version, audience decision and resulting provider delivery events.
Failures link to their account or recipient issue; retries respect provider semantics and do not rebroadcast to successful recipients.
Replies open or link the correct customer conversation and retain the campaign origin as context.
Snippets and message templates use one canonical content surface, with scoped pickers in Reply and Broadcast compose.
Provider-approved templates retain provider status and version constraints; a reusable internal snippet is not automatically an approved template.
Campaign analytics link to the existing scoped Reports/dashboard system rather than a second charts implementation.

## 10. Learning, automation and reports

Knowledge combines relevant existing documents with proposed improvements grounded in permitted staff answers and resolved work.
Reply guidance & snippets supports scoped retrieval for LLM-generated responses, with version, owner, permitted audience and source provenance.
Agents use retrieved guidance to formulate an appropriate answer; exact-string intent matching or blindly pasting the nearest snippet is not the response policy.
Learn from this answer opens a proposed addition or revision with the exact evidence and intended audience.
Agent-generated candidates explain the general lesson, proposed destination and any customer-specific material to remove.
Review occurs on the source conversation card and the existing document/change surface, not in a new approvals list.
Knowledge may link to outstanding proposals as document work; it must not become an approval inbox under another name.
Accepting a proposal writes a versioned document change through the existing knowledge contract and retains provenance.
Documents stay available through the existing Knowledge section and project/agent document surfaces; Comms is a scoped doorway.
Updates to customer-specific facts belong in that customer's authorized record, not in a general-answer library.
Revocation, deletion and corrected source answers must be reflected in the derived knowledge policy and review workflow.

Automations exposes routing, business-hours handling, agent assistance, follow-up and learning policy backed by existing scheduling/run primitives.
Automatic response policy is first-class: choose agent, channels/numbers, queues/customers, hours, allowed actions, escalation conditions and takeover behavior.
Offer clear modes such as Off, Draft assistance and Automatic within policy; show the effective mode on every affected conversation.
Do not turn this into universal per-message approval: apply approvals where the real provider/tool policy requires them, and otherwise honor authorized automatic sending.
If a desired automatic mode conflicts with an existing transport gate, explain that specific limitation instead of implying the gate was already removed.
Meaning-based decisions belong to model judgment; deterministic rules use structural account, assignment, membership, timing and state facts.
Every policy names its scope, authorizer, enabled state, effects and an example/test preview before activation.
Conversation activity explains which policy acted and opens that policy or run; configuration is not a detached settings destination.
Customer-agent setup reuses the Agent Designer; general workflow configuration must not become a second agent builder.

Reports links to existing project-owned dashboards with an explicitly selected project and audience; it does not invent a project to manufacture a team-wide dashboard.
Comms widgets answer staffing, response-delay, resolution, handoff and campaign decisions only when the data and audience permissions support the requested scope.
Every number drills into the entitled conversations or events that explain it, with its time window and definition visible.
Customer lifecycle conversion, conversation resolution and campaign delivery are different measures and must not share ambiguous labels.
Service targets distinguish business-hours clocks, waiting-on-customer periods and actual reply obligations.
No owner-only infrastructure telemetry or local execution cost is mixed into member-facing service reports.

## 11. Cross-surface completion checks

- From any Inbox row, identify customer, matter, receiving account and response owner without opening unrelated settings.
- Open the same customer on two numbers with two simultaneous matters; neither assignment nor sender identity is overwritten.
- Claim, handoff, agent draft and human send remain coherent with another operator viewing or typing in the conversation.
- Link two conversations to one existing ticket, then resolve one without silently completing the ticket or the other conversation.
- Change a customer's lifecycle while a support matter stays open; all three states remain understandable.
- Reach Mailboxes directly from Comms and reopen an old mail-card link without widening private-mail access.
- Configure a customer's assigned agent in the existing Designer and return to the same customer.
- In automatic mode, retrieve permitted snippet guidance, send within policy and inspect the evidence; human takeover prevents a competing late send.
- Switch tenant customer-record mode only through its planned migration process; native and external customers retain the same conversation and task doorways.
- Turn a permitted staff answer into a reviewed document revision with exact evidence and the correct audience.
- Draft a broadcast, inspect its exclusions and sender, schedule it, and trace a recipient reply into Inbox.
- A disconnected account explains the disabled action and opens its correct management home.
- On a phone, enter Comms, switch queue, open a conversation, inspect linked work and return with the unsent draft intact.
- On old and new native shells, verify section selection, native headers, Back, safe areas and reachable Comms entry points.
- Verify desktop, tablet and phone layouts headlessly with Playwright; verify native tab presentation on the actual native targets.
- Revoke a person's access while a conversation is open; content, counts, search and derived doorways stop exposing it.
- Confirm every implemented capability has its owning surface and at least one contextual doorway in the same delivery slice.
