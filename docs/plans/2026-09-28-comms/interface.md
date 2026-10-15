# Clients interface and navigation

Status: proposed product design; no capability in this document is a shipping claim.
This chapter defines the working surfaces, their doorways and their connections.
The evidence inventory and delivery plan determine which integrations are ready.
Customer names, addresses, telephone numbers and message contents are omitted.

## 1. The section people enter

Use **Clients** as both the section title and compact navigation label.
Clients owns customer-facing conversations; the existing Channels section keeps internal rooms and agent conversations.
An external communication channel means a connected business account or number, not an internal Nessie Channel.
Clients opens on its Dashboard at /comms/dashboard, as the user decided on 28 September 2026 ([Dashboard](dashboard.md)): lifecycle stages, the open queue beside the people working it, and conversations opened and closed per day. Every count on it opens the exact Inbox queue it counted, so the Dashboard is one step from answering a customer, never a wall in front of it.
On a phone, /comms is the Clients menu; wider layouts pin the menu and forward /comms to the Dashboard.
Subsequent section switches restore the last Clients screen, filters, selection and draft through the existing navigation ledger.

The main menu names recurring user jobs. It does not mirror the feature inventory or this plan's chapters.

| Placement | Item | What a person does here |
| --- | --- | --- |
| Main | Dashboard | See what is waiting, who is carrying it and how the week is going; open any of it |
| Main | Inbox | Answer, claim, hand over or follow up on a conversation; Mailboxes sits inside it |
| Main | Contacts | Find a customer and their conversations, contacts and open work |
| Footer | Settings | Set up accounts, routing, agents, business hours and connected apps |

Each main section leads with its line icon, and Inbox and Contacts each open and close their own submenu, both open to start with, on a phone's menu page as on a wide layout. There is no AI Agents section, because agents are present everywhere in Nessie. Broadcasts and Reports join the menu when they ship, not before (Rule zero).

**As built (first-run review, 2026-10-10):** a first-time team — one with no channel the reader can see — meets an introduction overlay and then the three setup steps on the Dashboard, with a help rail that explains the section's words; the menu draws Mailboxes only for a reader with a mailbox of their own and Merge suggestions only while one is open, and Locations hangs under Businesses ([dashboard](dashboard.md) §3 and §7, [review](../2026-10-10-clients-first-run-review.md)).

The persistent Clients menu nests All, Mine and Unassigned under Inbox with their open counts, then one row per team when the reader sees more than one Clients team, one row per account with its provider mark, and Mailboxes; deliberately saved views follow when those exist. Ownership selection lives here once; the compact queue header holds search, state and account filters, and shows every other narrowing — Open, a team, an assignee — as a removable chip. Following is available for explicit subscriptions when implemented.
Ownership views and handling-state filters are separate: Needs reply, Waiting on customer, Snoozed, Resolved and Closed for inactivity never masquerade as people or teams.
Workload is a supervisor view reached from Inbox when the person can manage assignments, not a second permanent destination for every operator.
Named team, brand and channel views are filters over that same Inbox implementation.
Settings contains Channels, Routing & agents, Business hours, Saved replies, WhatsApp templates and Connected apps; today its footer rows are Channels (Settings), Saved replies and Customer records.
Show only controls the caller may use. Saved replies also opens directly from the composer; templates open from the WhatsApp account and campaign composer.
These are scoped doorways into the existing owning surfaces, not duplicated account, agent, document or workflow editors.
Personal account management remains in Your settings. Reports appears only when there are entitled reports or the caller can create one.
Broadcasts becomes a first-class main section when it ships, because the inspected workspace contains 26 records, including several recent campaigns.
That observation justifies a delivery lane; it does not establish that every campaign type was used or succeeded.
All 46 snippets remain in scope for automatic reply retrieval. The user-facing control is **Saved replies**; embeddings and retrieval are implementation details.
The existing Knowledge section owns documents. Source links, **Save as reply** and **Suggest guide update** are contextual doorways into it.
Provider-approved templates retain their distinct editor and account status; sharing content primitives does not make them the same object as a saved reply.

## 2. Layout on desktop, tablet and phone

Desktop uses the existing global rail, a persistent Clients section menu in the same position and style as other section menus, a compact conversation list and a reader.
Customer context is an optional right-hand panel. On a wide desktop, keep the section menu, queue and reader visible when context opens if their minimum usable widths fit.
At intermediate widths, use the framework's context overlay or nested screen with a clear return. Keep the Clients menu consistent with the other sections rather than collapsing it specifically for customer context.
The selected view remains visible above the list. Phone context is a separate screen with Back to the same conversation.
The reader header owns assignment and state; the composer owns the exact outbound identity and reply action.
Every scrolling region has one owner; shell containers do not become additional competing scrollers.
Tablet uses the existing native dock or web navigation and the same responsive workspace components.
At the shared shell's single-column breakpoint, the section menu uses the same menu doorway as other sections. Until that breakpoint, it remains visible; customer context yields to a nested screen before the reader becomes unusable.
Phone presents list, conversation and customer/work details as successive framework screens.
Its root is the Clients menu itself, because the iPhone shell draws no web header for a drawer doorway; the Dashboard and the Inbox are one tap below it.
The fixed composer respects keyboard, safe-area and native-dock clearance published by the existing shell contract.
Back restores the previous list or conversation position; browser Back and Android Back use the same resolver.

The existing native bar contains Channels, Projects, Knowledge, Admin and Search.
Adding Clients requires a native release as well as the hosted interface change.
The user has not approved replacing Admin or Search; no removal is assumed here.
The user accepted iPhone's native More presentation on 28 September 2026. Keep the native bar with Channels, Clients, Projects, Knowledge and More. More opens a native action sheet for Admin and Search, each using the shared section routes. This gives the overflow room to open while the tab controller itself stays in its compact host above the persistent WebView. Do not replace the native bar with a custom bar just to expose six simultaneous icons.
Android retains six direct destinations, with accessible icon-only presentation when localized labels cannot fit legibly. Verify overflow selection, Back, reselect behavior and safe areas on the actual target platforms.
During rollout, the shared account menu supplies a Clients doorway that older shells can reach without a new tab.
Native capability negotiation must prevent an unknown Clients section from leaving old tab selection or chrome stale.

## 3. Route ownership and useful doorways

All routes, page types, parents, depth and linkable state extend the existing surface registry.
No separate router, history stack, custom modal navigation or copied Back implementation is introduced.

| Home | In-context doorway | Registry and layout intent |
| --- | --- | --- |
| /comms | Global Clients rail/tab, legacy-shell account menu | List root (`contextualList`): the Clients menu on a phone; forwards to /comms/dashboard on wider layouts |
| /comms/dashboard | Clients menu Dashboard; the /comms forward | Detail at depth 1; intent state `team`, `range`, `tab`, `inboxPage`, `memberTeam`, `memberStatus`, `memberPage` |
| /comms/inbox | Clients menu Inbox rows; Dashboard View all and counts | Detail at depth 1; intent state `view`, `state`, `endpoint`, `team`, `assignee`, `search` |
| /comms/new | Inbox New message, customer Message action | Compose Flow under Inbox; phone Back restores the recipient/account-scoped draft |
| /comms/search | Inbox Search | Results under Inbox; explicit query and filters, selected conversation returns here |
| /comms/workload | Inbox Workload action for supervisors | Entitled staffing view under Inbox; phone Back returns to the previous queue |
| /comms/conversations/:id | Inbox row, Dashboard Inbox card row, customer history, alert, linked ticket | Nested `splitInline` at depth 2 with an origin-aware parent: Back returns to the Inbox or the Dashboard that opened it |
| /comms/conversations/:id/client | Conversation customer header | Nested customer context; inline where space permits |
| /comms/conversations/:id/history/:streamId | Conversation History action | Entitled provider history with the conversation retained as return context |
| /comms/customers | Clients menu Contacts and customer search | Contacts directory with explicit filters |
| /comms/customers/:id | Directory row, conversation identity | Customer detail with shared TabBar sections |
| /mail | Clients Mailboxes and existing account/card links | Existing live-mail chooser; section ownership moves to Clients |
| /comms/broadcasts | Clients menu and customer segment action | Campaign list with draft/scheduled/completed filters |
| /comms/broadcasts/:id | Campaign row, delivery issue or report | Campaign detail; immutable sent content and delivery record |
| /comms/broadcasts/new | New broadcast, saved audience | Compose Flow through the existing framework |
| Existing Knowledge/document routes | Composer Saved replies, answer Save as reply or Suggest guide update, Settings Saved replies | One scoped source editor; no second Clients knowledge home |
| /comms/settings | Footer Settings and a contextual setup/problem link | Task-based settings index, visible to entitled editors |
| /comms/settings/routing | Settings Routing & agents; conversation reply-mode detail | Existing agents and automation infrastructure with Clients scope |
| /comms/reports | Clients menu once Reports ships, queue metric | Existing dashboard capability scoped to Clients data; the Clients Dashboard is not it |
| /comms/accounts | Settings Channels, sender health warning | Explicit registry parent /comms/settings; entitled accounts and supported Add channel flow |
| /comms/accounts/:id | Catalog row, receiving/sending account badge | Parent /comms/accounts; account detail; contextual entry retains origin-aware Back |
| /comms/integrations | Settings Connected apps, CRM/scheduling problem or setup link | Explicit parent /comms/settings; supported apps and canonical connection management |

Keep the existing /mail account, thread and compose addresses valid; do not build a second mail reader under /comms/mail.
Existing agent-owned hosted mailboxes retain their own surface and authorization; offer relevant doorways rather than copy them.
Account configuration links reach the canonical personal or shared account controls with origin-aware Back.
Registry-declared URL state carries view, filter, sort and selected section, not reply text or customer message content.
Needs routing is an Inbox filter over ordinary conversations; opening a result uses the same `/comms/conversations/:id` detail route, not another row type or router.
Source links from documents, tasks and reports identify the exact entitled conversation or message when available.

## 4. Inbox: what staff see and do

The list and route unit is one operational **conversation**, with a stable Nessie conversation ID; it is the topic/matter described in Architecture.
Provider streams have separate IDs and remain source history. Splitting allocates a new conversation ID while the original ID and existing links stay valid.
Full provider history is reached from a conversation's History action through a nested, permission-checked stream route; provider IDs never substitute for conversation IDs.
One customer can have several concurrent matters; a WhatsApp stream may carry several topics over time.
A provider thread or stream is transport evidence linked to the work conversation; identities must not be conflated.
Splitting or linking matters is an explicit staff action, with agent suggestions available for review.
Preserve provider ordering, thread references and received-through account when rendering linked messages.
Do not merge unrelated matters by matching subject wording or by assuming one active topic per telephone number.

| Control or row element | Decision or action it supports |
| --- | --- |
| Mine / Unassigned / All | Select responsibility scope within the caller's entitlements |
| Saved view | Reopen a named team, brand, account or service view with visible criteria |
| Search | Find permitted conversations, customers or message references without widening access |
| Customer identity and topic | Distinguish the person from the particular matter being handled |
| Receiving account badge | Know which business identity the customer contacted |
| Reply owner | Know who is accountable for the next response |
| Needs reply / Waiting on customer / Snoozed / Resolved / Closed for inactivity | Decide which next action is appropriate; Architecture defines obligations and transitions |
| Latest relevant message and time | Choose what to open next without an unread-count wall |
| Due or overdue indicator | Prioritize against a named response/follow-up obligation |
| Agent working indicator | See a currently running action, with a link to its visible activity |

Default priority is the oldest outstanding customer reply obligation within the chosen queue; expose sort changes explicitly.
The Inbox ([layout](inbox.md)) opens on open conversations and groups email conversations into one row per sender and keeps non-email conversations separate: the customer, the latest customer or staff message with its direction, the matter, the reply wait and the holder. Its order is one sort control — Waiting longest, Newest or Oldest — remembered per browser and starting on Waiting longest; its state, account, team, assignee and search narrowings stay in the URL, each shown as a removable chip.
Only display a response deadline when an actual service target or promised follow-up supplies it. Never manufacture an SLA to decorate the list.
Reply-needed count opens that exact filtered queue. A count without a usable destination is removed.
Use **New message** for deliberate outbound contact; keep recipient and account selection explicit, including unlinked contacts and provider limits.
Following is a saved subscription filter, not a fourth ownership state. Team, account, assignee, needs-reply state and due time remain independent visible filters.
Unassigned means no human assignee and no active agent responder. Agent-owned work stays visible in All and the assignee/agent filter; it does not need another permanent menu or ownership view.
Escalation pauses automatic replies, releases the agent's response role and records a reason such as **Alex needs help: missing guidance**. Assign the configured entitled, available person, or return it to Unassigned + Needs reply and notify the endpoint monitor.
Customer lifecycle, Replied by agent and source document/version are available as explicit saved-view criteria when their underlying data is entitled. Counts use the same permission and freshness rules as the rows.
Every production endpoint has a named monitoring team/person and an Unassigned destination. Unmatched arrivals retain one reply obligation and notify the monitor according to coverage and existing preferences.
Outside coverage, retain the badge and next-business-period alert; no invented after-hours promise or acknowledgement without an explicit policy.
On a split stream, one exact provider reply reference can route to the corresponding conversation. An ambiguous unreferenced message is shown once as **Needs routing**, with one coordinating owner; an automatic substantive reply waits for primary-conversation selection.
Needs routing reuses a normal durable intake conversation per unresolved stream/episode, so its queue row and notifications have a stable destination. Each message keeps one reply obligation.
After staff route all pending messages, close intake and retain its original URL as routing history with authorized destination links. Redirect only a real merge with one surviving conversation.
Other relevant conversation links provide context, not additional rights to answer the same message. Never create a separate reply obligation for every linked topic.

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
The Inbox draws the conversation as one header row (holder, Resolve and the transitions the API allows, customer details), a timeline of bubbles — the customer's on the left, the team's on the right, internal notes as a tinted card — and one reply card whose tabs are Reply and Internal note, tinted in note mode, naming the sending account and recipient, with `/` for saved replies ([layout](inbox.md)).
The Reply composer names the recipient, outbound account/number and any provider restriction before Send.
Channel switching is deliberate and preserves which identity will send; it does not silently reroute failed messages.
Email replies retain subject, recipient and structural threading controls appropriate to email.
WhatsApp replies expose the applicable session/template state and available approved template choices.
Unsupported attachment types, unavailable transport actions and account failures are explained beside the blocked action.
Customers' files are kept and shown in the timeline — pictures open full size, video and audio play in place, other files download — and the reply card's paperclip sends files where the channel can carry them (email, a Facebook Page); a channel that cannot (Instagram, SMS) offers no paperclip ([layout](inbox.md) §4–§6).

Agent suggestions appear as editable drafts with evidence links in assist mode. Email offers On request or Draft: every email requires a person to review it and press Send. Meta and SMS retain authorized automatic replies. Legacy email Auto settings display as Draft without a read-time configuration write.
Show the agent and response state in one compact line, such as **Alex is replying · Take over**; evidence and run detail expand on demand.
That line shows the one effective responder. A human owner or takeover pause prevents automatic sending until an explicit **Resume auto replies** handoff.
Otherwise an explicit conversation agent or uniquely resolved routing policy selects the responder; a customer's assigned agent participates only when selected by that policy. Conflicting policies block activation, and specialists return work through the selected responder.
Resume records a new handoff, checks current authority and latest messages, and advances the send revision; returning online, a timer or reopening the conversation never silently cancels a human takeover.
Email agent setup offers **On request** and **Draft**, with the human Send requirement beside the choice. Its conversation line says the agent is preparing drafts and offers **Resume drafting** when paused. Other channels retain their existing automatic-reply choices and **Auto replies on** / **Paused** presentation.
Do not place a permanent AI explanation card between the latest customer message and the composer.
Take over suspends automatic response work and blocks un-dispatched sends; a send already accepted by the provider cannot be recalled, and that race is shown explicitly in delivery activity.
An automatic reply can expose the guidance and sources it used to entitled staff without putting internal evidence into the customer message.
The existing send/approval contract remains authoritative for each transport and agent, including connected-mail constraints; staff see the specific blocked action and how to resolve it.
Approval cards stay in the relevant internal collaboration conversation or the authorized approver's Personal Assistant conversation; never transmit an internal approval request to the customer.
There is no approvals Inbox and no permission implied merely by pressing an agent-generated card.
Resolve records the conversation outcome. Follow up schedules an internal reminder to the accountable owner; snoozing records its wake time and reason and does not authorize a customer send or create a Task deadline.
Scheduled customer messages are a separate explicit action: pin the audience, account and payload, then recheck authority, sender fence and provider window/template eligibility at dispatch.
Waiting means **Waiting on customer**. An internal dependency such as **Waiting for Maya** remains an owned Needs reply conversation with that dependency visible; it does not stop the customer's reply clock by changing labels.
If enabled, inactivity closure records **Closed for inactivity**, separately from an operator's resolution and from ticket completion. A new message reopens it under the configured policy.
Closing summaries and outcome categories retain their source; generated notes are identified as such and remain correctable.
A reply reopens the same conversation and preserves earlier outcomes. Retain its prior human only while active, entitled and available under existing status; otherwise route to the monitored Unassigned queue. A retained takeover pause never resumes automatically.
The architecture's **No reply needed** disposition handles messages that need no response, separately from customer resolution; it remains reviewable and creates no customer-response obligation.
If that leaves no obligation or other active work, resolve the conversation with **No action required**, excluded from customer-resolution and response metrics. Reversing the disposition restores the original receipt time.
Handoff lets the sender add a concise internal note and names the receiving person, team or configured agent.
The recipient sees the same conversation and sources rather than a summary that becomes a disconnected copy.
The activity view distinguishes proposed, running, awaiting approval, completed, failed and cancelled agent actions.
Drafts belong to conversation, reply/note mode, sender account and recipients. Navigation, evidence, contact context, filters and live updates preserve them.
Switching accounts or reply/note modes never silently carries text into a different external audience. Warn at the consequential send if the context changed.
After a reply or closure, preserve the queue position and offer Next conversation. Keyboard actions must be discoverable and must not send on an ambiguous shortcut.

## 6. Workload and collision visibility

Workload is an Inbox view and contextual supervisor doorway, not a separate employee-monitoring product.
Show assigned open conversations, unassigned work, waiting work and service obligations for the entitled operational scope.
Roster identity and membership come from the existing UOA-backed directory; Clients does not create a second staff roster.
Availability, conversation ownership, viewing, typing and agent execution are different signals with different labels.
Use the existing availability/status source; an unknown status is not proof that someone can accept a handoff. Do not add a second roster or a speculative load-balancing system.
Deactivation or removal releases affected open work, pauses automation authorized by that person and alerts the intake monitor. Historical authorship remains intact.
Cross-team handoff requires access to the conversation and retains the CRM link's original scope. An inaccessible existing customer shows **Restricted customer** with an access request, not a Create customer action that would clone the record.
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
Each UOA organisation/team pair selects DeepCRM or one external CRM as customer-record authority; both use the same Nessie Customers interface.
The first release has one CRM profile authority for that scope, not a per-field or per-person mix. Clients assignments and conversation links are local operational facts, not duplicate CRM fields.
Brands are explicit account/filter attributes unless already represented by separate authorized teams. Cross-team customer references remain separately scoped; never merge them based on name or phone alone.
An authorized tenant administrator configures **Customer records** under Settings → Connected apps, including account, mapping and intended visibility.
Native mode reads and edits customers through the existing DeepCRM project, not a new Nessie customer database; external mode similarly retains stable links rather than competing authoritative profiles.
Normal customer work does not offer a CRM-mode switch or explain record authority. Show a discreet **Open in HubSpot** link where useful; surface freshness when stale data affects a decision.
External fields retain their source and supported edit destination; editable fields write through the CRM contract under the caller's authority.
An unavailable CRM shows stale/unavailable data honestly and does not silently switch to a locally editable customer copy.
The queue may reuse the minimal governed read-only CRM display projection defined in Architecture. Stale data never substitutes for current access; filtering or counting by inaccessible customer fields is forbidden.
Nessie-specific conversation links, assignments and work references remain reachable in either mode.
Default customer detail shows contact details, current owner and open conversations/work. Use the shared TabBar only when content needs separate sections: Conversations, Tickets, Documents and Activity.
Do not render empty tabs or duplicate Overview/Activity/Conversations timelines. A new contact can be linked or created in the chosen CRM without blocking the initial permitted reply.
A new sender may remain a minimal, unlinked endpoint identity; general guidance and Link customer work without inventing a local CRM profile. The human pilot still requires a working customer lookup/link/create path in its selected CRM mode.
Lifecycle is a customer relationship field, such as lead or active customer; it is not the resolution state of every conversation.
Changing a lifecycle stage leaves independent open conversations and tickets open unless a separately configured action says otherwise.
Contact matching and proposed merges must show evidence and allow correction; no silent customer merge across teams or brands.
Endpoint verification, opted-out states and sending restrictions stay visible where a reply or campaign audience depends on them.
A suggested match is not a verified customer. Until an endpoint is verified and linked through the approved identity process, agents can provide general guidance but cannot disclose that customer's private CRM/ticket facts.
Recheck that binding at dispatch. A provider-verified phone number proves control of that endpoint, not necessarily ownership of a particular customer account.
Customer context distinguishes suggested matches, linked records and verified disclosure scope. **Verify contact** is available only to an authorized verifier and records evidence, person/company scope and permitted fact classes under the policy in Architecture.
Imported associations start linked unless their evidence has been reviewed; a bulk review can process evidence, but cannot trust every imported phone number by default. Changed endpoints or relationships invalidate the relevant verification.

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
An explicitly enrolled shared support mailbox remains listed and labeled **Shared inbox**. Reply/New message opens the corresponding Clients conversation/compose flow, retaining thread, recipient and return context.
Legacy `/mail` sends for that enrolled endpoint use the same server-side dispatch claim, takeover fence and authority; an old client cannot bypass collaboration controls.
If a thread is unlinked, create or select its conversation before dispatch. Reading remains available; personal and non-enrolled mail retains its current contract.
Reconcile out-of-band provider Sent mail into the same history where supported, visibly attribute it and stale affected drafts. Nessie cannot retroactively lock or recall another application's send.
Personal connected mail stays private; appearing beside shared Clients does not enroll it into team ingestion or a shared archive.
Sharing or enrolling a mailbox is an explicit product decision with its own data and authorization contract.
The provider remains authoritative for the existing connected-mail surface; hosted agent mail remains a separate storage model.
Customers, conversations and agents may link to permitted mail references without copying private message bodies into shared metadata.

Settings → Channels lists connected accounts and the actions available for each:

| Label | What it means |
| --- | --- |
| Connected | The account is usable for the stated actions |
| Reconnect | Authorization needs repair; opens that account's connection flow |
| Replies unavailable | Reading works but replies need a named missing permission or unsupported provider action |
| Sending paused | An operator or provider has paused sending; names the relevant action to resume |

Each row names provider, human account label, personal/shared scope and relevant capabilities.
Show restrictions beside the affected action. A card does not need a checklist of every successful capability.
Account detail shows inbound routing, sender identities, access, agent grants, webhook/sync health and recent actionable failures.
Connect, reconnect, test and disconnect reuse canonical connection controls and their existing authorization.
Multiple WhatsApp numbers or email accounts are separate connection records, not separate hardcoded Inbox implementations.
The plan must label Gmail/SMTP-IMAP live mail separately from observation connectors and any planned shared-inbox adapters.
Microsoft observations, for example, do not prove that an Outlook review/send surface already exists.

Settings → Connected apps manages supported apps separately from message accounts, while sharing canonical account controls.
Respond's observed Connected badges for HubSpot, Make, Zapier and API are audit evidence, not proof that their mappings or live traffic work, nor that Nessie already implements them.
That comparison belongs only in the research/delivery documents. It never appears on a staff integration card.
Add channel and Connect app offer only implemented setup paths. Research-only adapters, SDKs and unbuilt capabilities stay in the plan, not as disabled speculative product tiles.
The implementation inventory covers these groups; it is not a specification for six additional user-facing navigation categories:

| Integration group | Entries and contextual doorways |
| --- | --- |
| Customer records | Native Nessie experience backed by DeepCRM, HubSpot, Salesforce; opened from customer source/edit controls |
| Scheduling | Cal.com, Calendly, Google Calendar; opened from appointment and availability actions |
| Workflow automation | n8n, Make, Zapier; opened from automation setup and delivery history |
| Acquisition | Meta and TikTok ads; opened from conversation acquisition context and campaign reporting |
| Programmability | Webhooks, API, Dialogflow; opened from authorized integration configuration |
| Data and agent tools | Google Sheets, SDK and MCP; opened from workflows and existing tool configuration |

Supported setup flows explain a real plan restriction where it blocks setup. They do not repeat migration or engineering readiness commentary.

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
An explicit provider reply reference to a campaign message opens or reuses one conversation for that customer, account and campaign, rather than attaching to unrelated support work.
Without a reliable reference, an agent can suggest the destination; ambiguous routing waits for staff confirmation before an automatic substantive reply. Recent-send timing and keyword matching are not proof of campaign origin.
Staff may deliberately link/merge related conversations while preserving stable links; repeated replies to one campaign do not create one topic per message.
Saved replies reuse canonical knowledge content with a scoped composer picker. WhatsApp templates have provider approval/version controls reached from account settings and campaign/reply compose.
Provider-approved templates retain provider status and version constraints; a reusable internal snippet is not automatically an approved template.
Campaign analytics link to the existing scoped Reports/dashboard system rather than a second charts implementation.

## 10. Saved replies, agent setup and reports

Existing Knowledge combines relevant documents with proposed improvements grounded in permitted staff answers and resolved work.
Saved replies supports manual insertion and the same scoped retrieval for agent responses, with version, owner, permitted audience and source provenance behind the shared content surface.
Agents use retrieved guidance to formulate an appropriate answer; exact-string intent matching or blindly pasting the nearest snippet is not the response policy.
**Save as reply** opens a reusable reply draft; **Suggest guide update** opens a proposed document revision with exact evidence and intended audience.
Agent-generated candidates explain the general lesson, proposed destination and any customer-specific material to remove.
Review occurs on the source conversation card and the existing document/change surface, not in a new approvals list.
Knowledge may link to outstanding proposals as document work; it must not become an approval inbox under another name.
Accepting a proposal writes a versioned document change through the existing knowledge contract and retains provenance.
Documents stay in the existing Knowledge section and project/agent document surfaces; Clients actions open those same surfaces. No top-level Learning dashboard is added.
Updates to customer-specific facts belong in that customer's authorized record, not in a general-answer library.
Revocation, deletion and corrected source answers must be reflected in the derived knowledge policy and review workflow.
An existing document revision offers **Affected conversations**, opening Inbox filtered to replies that used that source/version. **Replied by agent** supports review of automatic answers; staff inspect and correct through the normal conversation. No automatic mass correction send follows a document edit.

Settings → Routing & agents configures who answers and when a person takes over; Business hours configures coverage and timing. Existing scheduling/run primitives own execution.
Automatic response policy is first-class: choose agent, channels/numbers, queues/customers, hours, allowed actions, escalation conditions and takeover behavior.
Offer provider-appropriate choices: email has On request and Draft, both requiring human Send; other channels retain automatic-reply choices. Show the current effect compactly in the conversation.
Do not turn this into universal per-message approval: apply approvals where the real provider/tool policy requires them, and otherwise honor authorized automatic sending.
If a desired automatic mode conflicts with an existing transport gate, explain that specific limitation instead of implying the gate was already removed.
Meaning-based decisions belong to model judgment; deterministic rules use structural account, assignment, membership, timing and state facts.
Automatic replies respect validated transport automation/echo flags and configured per-conversation/recipient budgets. The model decides whether content needs a response; sender-name heuristics and keyword rules do not classify newsletters or intent. Exhaustion or uncertain eligibility hands off visibly.
Editors choose channels, customers/queues, allowed work and escalation recipient, then preview behavior before activation. Authorizer and detailed grants remain in setup/activity details, not repeated in every reply.
Conversation activity explains which policy acted and opens that policy or run; configuration is not a detached settings destination.
Customer-agent setup reuses the Agent Designer; general workflow configuration must not become a second agent builder.

Reports links to existing project-owned dashboards with an explicitly selected project and audience; it does not invent a project to manufacture a team-wide dashboard.
Before a pilot uses Create ticket or Reports, setup selects the existing project, board and dashboard audience, validates access, and records who owns them. Without that setup, explain the missing selection at the action; do not render an empty imitation of either surface.
Clients widgets answer staffing, response-delay, resolution, handoff and campaign decisions only when the data and audience permissions support the requested scope.
Every number drills into the entitled conversations or events that explain it, with its time window and definition visible.
Customer lifecycle conversion, conversation resolution and campaign delivery are different measures and must not share ambiguous labels.
Agent escalation, reopening after automatic replies and human corrections support service review when their definitions and exact underlying events are available; they do not create another AI dashboard.
Service targets distinguish business-hours clocks, waiting-on-customer periods and actual reply obligations.
No owner-only infrastructure telemetry or local execution cost is mixed into member-facing service reports.

## 11. User-facing copy and information test

Every proposed screen must name a person, a current job and the next action before it earns a menu item.
Navigation uses familiar objects and verbs. Work, Improve and Manage add no useful discrimination to this small menu and are removed.
Engineering terms such as endpoint, authority, source basis, capability contract, provenance, projection and adapter stay in implementation documents.
Use specific messages: **Reconnect Support WhatsApp**, **Waiting for Maya**, **Open in HubSpot**, **Choose a template**, **Save as reply**.
Do not explain the user's original request back to staff with paragraphs such as “Guidance agents retrieve, answers staff reuse and evidence-backed improvements.”
A normal populated screen needs a useful list or working content, not a subtitle narrating the feature. Empty and failure states explain the next useful action.
Learning, retrieval and orchestration can run automatically without becoming destinations. Their results appear in the conversation or existing document/ticket surface.
The complete integration research remains available to implementers; product users see the accounts, apps and actions they can actually use.
Role and permission checks remove irrelevant setup actions while preserving daily work and contextual recovery doorways.

## 12. Cross-surface completion checks

- From any Inbox row, identify customer, matter, receiving account and response owner without opening unrelated settings.
- Open the same customer on two numbers with two simultaneous matters; neither assignment nor sender identity is overwritten.
- Claim, handoff, agent draft and human send remain coherent with another operator viewing or typing in the conversation.
- Link two conversations to one existing ticket, then resolve one without silently completing the ticket or the other conversation.
- Change a customer's lifecycle while a support matter stays open; all three states remain understandable.
- Reach Mailboxes directly from Clients and reopen an old mail-card link without widening private-mail access.
- Configure a customer's assigned agent in the existing Designer and return to the same customer.
- In automatic mode, retrieve permitted snippet guidance, send within policy and inspect the evidence; human takeover prevents a competing late send.
- Choose DeepCRM or an external CRM during setup and verify either mode independently. First release has no live authority-switch control; later switching requires the explicit migration gate in Delivery.
- Turn a permitted staff answer into a reviewed document revision with exact evidence and the correct audience.
- Draft a broadcast, inspect its exclusions and sender, schedule it, and trace a recipient reply into Inbox.
- A disconnected account explains the disabled action and opens its correct management home.
- On a phone, enter Clients, switch queue, open a conversation, inspect linked work and return with the unsent draft intact.
- On old and new native shells, verify section selection, native headers, Back, safe areas and reachable Clients entry points.

The initial hosted-admin doorway works in existing five-tab native shells from the account menu. Those shells reject an unrecognized `comms` section in the `nessie:screen` message, so the shared bridge reports the last recognized tab section while preserving the actual Clients path, title, depth and Back state. This keeps chrome and Back current without changing the selected five-tab destination. A dedicated native Clients tab remains a separate platform release and must be verified on the installed iOS and Android shells before it is advertised.
- Verify desktop, tablet and phone layouts headlessly with Playwright; verify native tab presentation on the actual native targets.
- Revoke a person's access while a conversation is open; content, counts, search and derived doorways stop exposing it.
- Confirm every implemented capability has its owning surface and at least one contextual doorway in the same delivery slice.
- During staged migration, show legacy-account history coverage and the entitled Respond doorway; label work handled there, prevent a Nessie send on that account and tell agents when relevant context is unavailable.
- An operator answers, takes over, adds an internal note, uses a saved reply and hands off without opening Settings or reading architecture explanations.
- On wide desktop, customer context preserves the queue and reply surface; phone Back restores the exact conversation and draft.
- Different conversations and reply/note modes retain distinct drafts through view changes and live updates.
- Each Inbox filter actually changes the matching rows/count, and each report metric opens its exact underlying queue.
- No user-facing screen contains research status, implementation readiness, migration prose or a control whose only result is explaining where a real control would be.
