# Clients delivery, migration and acceptance plan

Status: proposed delivery sequence, based on the inspected workspace and source audit on 28 September 2026. This document authorises no live channel changes, exports, messages or campaign sends. Phases have evidence gates rather than estimated dates.

## Outcome and scope

Replace Respond.io only when staff can run the actual customer operation from Nessie: WhatsApp, help email, both Instagram accounts, assignment and handover, customer history, and the broadcast workflows the team actively relies on. Merely receiving a message in a new inbox is not replacement readiness.

The observed connection inventory is two WhatsApp entries, including one labelled Testing and one support number; one help email; and two Instagram entries. Names, addresses, phone numbers, credentials and customer content are intentionally excluded here. An entry in Settings is evidence of configuration, not proof that every transport or feature works.

The inspected workspace shows Growth. Its workflow configuration includes draft/stopped work and its AI Agents setup is inactive; AI Assist has snippets enabled and outside knowledge disabled. HubSpot, Make, Zapier and Developer API are Connected, and a Draft response field suggests a possible external draft-generation path. These are configuration evidence, not proof of execution. Required broadcast behavior must work before each sending account moves.

Build the smallest complete path through the existing platform. Clients adds channel accounts, external conversations, customer identity links and collaboration state. The built-in customer experience uses the existing sibling DeepCRM service; it does not rebuild contacts/companies in Nessie. Actionable customer requests extend and link Nessie's existing Task/board system; they do not create a separate Case engine, competing task state machine or second assignment directory.

DeepCRM deployment stays separate by the user's decision: hosted Nessie connects to the existing service; self-hosted operators install and maintain DeepCRM themselves and configure its connection. Endpoint configuration and OAuth/resource validation must work for that separately installed service before claiming self-hosted DeepCRM support. There is no bundled CRM installer or automatic migration of the existing installation.

## Delivery dependencies

Phases 3 and 4 are parallel implementation workstreams, not successive product releases. Their gates both precede the operational pilot: the first named account's Phase 6 cutover to real customer work by named staff. Staff collaboration and automatic grounded agent replies ship together, after that account's required Phase 5 campaign gate. Read-only import, shadowing and a test number are verification stages, not an operational pilot.

| Workstream | Depends on | Evidence needed to progress |
|---|---|---|
| Navigation and mailbox doorway | Existing navigation framework | Clients can be opened from desktop and mobile; Mailboxes opens the existing mail surface. |
| Customer identity and history | DeepCRM/external CRM authority, entitlements, channel-account identity | Same customer can have several verified endpoints without merging access. |
| WhatsApp transport | Meta/BSP ownership and number configuration | Test endpoint receives, sends and reports delivery under the right number. |
| Email collaboration | Shared business-mail retention decision | Business mail imports correctly; existing personal mail remains private. |
| Instagram transport | Each account's verified API/permission setup | Both accounts pass inbound, outbound, attachment and recovery checks. |
| Staff work queues | Conversation identity plus Task links | Assignment, handover, waiting and next action work without a parallel task engine. |
| Agent assistance and knowledge | Source provenance and tool access | Drafts and documentation retain source links and permitted audiences. |
| Broadcast parity | Channel capability, audience and sender authority | Required campaign flows pass scheduling, consent, delivery and failure tests. |
| Provider cutover | Pilot gates, account-specific broadcast parity and import reconciliation | One sending authority per migrated number/account; its required campaigns and open work remain usable. |
| Respond.io retirement | All required providers and active broadcast parity | No operational dependency or unaccepted history gap remains. |

## Phase 0 — establish the migration contract

1. Name the first operational account and staff, preferably an account with no campaign dependency; Support WhatsApp is eligible only after its required broadcast parity passes. Confirm what the Testing entry actually connects to and whether it is a real business number or Meta-issued test resource. Do not migrate or delete it merely because of its label.
2. Record each channel's provider resource ID, connection mode, owner, inbox audience, sender identity and currently required message types in a restricted operational inventory.
3. For WhatsApp, distinguish WABA, business phone-number ID, BSP/credit line, number registration and any Business App coexistence. These are different migration decisions.
4. For Instagram, inspect each account independently: business/account linkage, granted API permissions, webhook configuration, supported reply/media actions and any review requirements. Do not infer support from the other account.
5. Map every required campaign type to its sending account and capture audience selection, exclusions, templates, scheduling, ownership, approval, pause/cancel, delivery visibility and retry rules. Its parity gate precedes that account's cutover, not merely retirement.
6. Map Respond.io users and teams to existing Nessie users/teams. Preserve historical actor IDs even when someone is inactive; do not make an old staff member the current owner by accident.
7. Choose the pilot's CRM explicitly for its exact UOA (organisation, team) scope: existing DeepCRM or an external CRM such as HubSpot. Each scope has one provider owning the complete CRM profile; no hybrid per-field authority. Map schema, IDs, writes, sync/conflicts, deletion and outages. Brands are endpoint/routing filters; do not flatten DeepCRM tenancy or silently merge cross-team profiles. Keep Clients assignments local.
8. Decide which shared business-mail accounts may be imported and retained. Existing private connected mail is not silently promoted to a shared customer store.
9. Inventory external automation behind Connected HubSpot, Make, Zapier and Developer API, including the Draft response field. Trace inbound/outbound webhooks, polling, triggers, writers and credentials with their owners; an inactive built-in workflow does not prove automation is absent.
10. Preserve the integration catalogue as extension seams: scheduling (Cal.com, Calendly, Google Calendar), CRM (HubSpot and gated Salesforce), automation (n8n, Make, Zapier), ads (Meta/TikTok), developer API/webhooks/Dialogflow and Sheets/SDK/MCP. Availability in the catalogue is not evidence that each is configured or required for launch.
11. Record preserve/change/drop decisions for the observed one-day idle auto-close, generated closing notes, closing categories, AI summaries and collaboration/following behavior. A kept idle-close policy never completes linked Tasks; preserve the outcome data needed by reports.
12. Determine whether calls are used and what call history must remain. Name the required live-calling or provider-app fallback and call-log treatment; explicitly record deferral only if unused or an accepted limitation. This verdict is a retirement gate.
13. Name each endpoint's intake team, monitor, coverage hours and escalation recipient. Select existing project/board defaults and the explicit project audience for pilot reports; do not manufacture them implicitly.
14. Agree Suggested/Linked/Verified identity evidence, the separate verifier capability, person/company disclosure scopes and imported-link review under [Architecture](architecture.md#customer-endpoint-verification). Record revocation/freshness rules and bounded automatic reply/rate budgets.
15. Name who monitors each system during dual running, the history coverage fallback, pilot duration/sample and exit/rollback tolerances. Access leaks, competing senders and unrouted/lost work are stop conditions, not acceptable error margins.

**Gate:** the capability matrix records required behavior per account, selected CRM, intake coverage, verification policy, closing/collaboration/call decisions and project/board/report defaults. Each capability names a home and doorway. Choose the CRM before Phase 3/4; its human UI and agent paths must pass before those journeys are accepted and before the Phase 6 operational pilot. A Connected badge is insufficient.

**Pilot CRM recommendation:** retain HubSpot if Phase 0 confirms the observed connection has live downstream dependencies. Start with the supported identity/company, owner and lifecycle reads, link/create contact, and Open in HubSpot actions; defer general field editing. If it is unused or a reconciled migration is deliberately selected, DeepCRM is valid. Prove the other mode on an independent UOA scope for product release. Pilot and Respond retirement require only this operation's selected mode; neither requires an unrelated CRM migration.

### Existing headless CRM integration gate

The sibling is `dictator@dictator.local:/Users/dictator/Projects/deepcrm.live`. Its actual code implements generic records, schema metadata, person/company/deal templates, links, notes, timelines, tasks, search, merge, pipelines, compliance, files/events and HMAC webhooks. Its README's old “no code yet” line is stale; the Nessie-side integration remains a plan in the inspected checkout. See [cross-repository evidence](deepcrm-inventory.md).

- Prove live service readiness and the Nessie bridge separately; historical deployment/test evidence is not a current end-to-end pass.
- Reuse the authenticated MCP boundary and UOA org/team mapping. The Clients customer facade must not access DeepCRM's database or invent an unauthenticated CRM REST surface.
- Prove both agent calls and human UI actions under real user authority. The existing product provenance contract must not be satisfied by fabricating an agent/run identity for a human click.
- Install or map the appropriate live schema deliberately, discover it through MCP, and preserve DeepCRM visibility and attribute sensitivity. A built-in customer page is a view over CRM records, not a second record owner.
- Resolve task overlap explicitly: Nessie Task remains the operational work authority; DeepCRM's existing task/activity capability receives a stable link/projection where useful, never an independent completion/assignment state.
- Exercise both setup modes through the same facade on independent UOA scopes for product release, one provider per exact organisation/team scope. Record keys include provider connection, that scope and provider ID; all entitled profiles remain discoverable with scope labels. No profile has split authority across DeepCRM and another CRM. Pilot/retirement require the selected mode only.
- Choose the pilot mode before building dependent customer journeys. If retaining HubSpot, prove its adapter and existing automation mappings; if moving to DeepCRM, first approve and reconcile the migration of HubSpot records/dependencies. The selected mode's real human and agent operations are prerequisites to Phase 3/4.
- Keep unlinked phone/email/Instagram senders usable as minimal endpoint identities. General replies and later Link customer work without a fabricated CRM row; suggested matches cannot unlock private CRM/ticket replies.
- First release offers both modes at setup but no populated-scope switch. A later switching workstream must pass ID/schema mapping, writer pause, reconciliation, conversation-link preservation, cutover and rollback gates before exposing that action.

## Phase 1 — navigation, foundations and faithful read-only history

- Add Clients to the shared navigation framework with its own contextual menu. Reuse the existing mail page under Mailboxes; existing mail links remain canonical and usable.
- Follow the user-job navigation in [Interface](interface.md): five recurring destinations and one Settings doorway. Keep research inventories and implementation-readiness labels out of product screens.
- Establish explicit account/endpoint identity: provider, provider account, business number/mailbox/Instagram account, connection reference, entitled team and available capabilities.
- Fix the routable unit: an operational conversation is one topic, addressed by `/comms/conversations/:id`. Keep provider stream IDs separate. Splits allocate a new ID while old links stay stable; linking does not change IDs; intentional merges retain audited, authorized redirects. Full history is nested at `/comms/conversations/:id/history/:streamId`.
- Add source references to imported records: source system, workspace, channel, contact/conversation/message identifiers, event time and import time.
- Preserve channel-specific threading and sender provenance. A current assignee is not the author of every message on that conversation.
- Implement customer/contact endpoint association conservatively. Suggestions remain suggestions until reliable evidence or a human links them; merge operations preserve provenance and never merge permissions.
- Import associations as Linked unless a capable verifier reviews actual auditable prior proof. Build the minimal read-only CRM display projection through public contracts/change feeds, with version/freshness/deletion and live entitlement checks; exclude sensitive fields. Search, lifecycle filters and counts must not leak revoked visibility or widen access during an outage.
- Add bounded history import with checkpoints, coverage dates, per-resource errors and a visible distinction between missing history and an empty conversation.
- Keep imported events inert: no customer replies, new-work notifications, broadcast sends, follow-up runs or historical SLA inflation.
- Import attachments only through the existing FileService with the original audience. A metadata row or remote URL is not proof that the file's durable bytes are available.
- Verify account disconnect, team removal and employee deactivation revoke relevant reads, searches, downloads and agent access live.

**Gate:** a read-only sample presents a truthful, permission-correct history with an explicit completeness report. The team can open Clients and reach Mailboxes on desktop and mobile.

## Phase 2 — real provider paths and read-only validation

Use read-only shadow validation where the provider and subscription actually permit it. Respond.io remains the sole sender during that stage. If safe mirroring is unavailable, use a separate controlled number/account or an offline history sample; do not silently switch production callbacks to obtain test traffic. The operational pilot begins only at Phase 6.

| Provider | Build and prove | Keep explicit |
|---|---|---|
| WhatsApp | Inbound events, outbound operations, templates, supported media, delivery states, reconnect/replay and number selection. | Service-window/template restrictions, account quality, number-specific authority and provider uncertainty. |
| Help email | Historical/incremental import, sent-mail reconciliation, threading, reply/reply-all, attachments and failure handling. | Existing SMTP/IMAP is live/no-store today; shared retention is a deliberate new policy. |
| Instagram account A | Its own connect, receive, reply, supported media and reconnect path. | Actual provider permissions and capabilities, not a generic social-channel promise. |
| Instagram account B | The same contract exercised under its distinct resource identity. | No credential, recipient or webhook routing crossover between accounts. |

- Reuse the existing communications credential coordinator and provider registry. Extend the account projection rather than creating another settings/credential system.
- Keep the connector layer responsible for authentication, transport, normalisation and synchronization. Classification and routing decisions belong to agents/workflows.
- Reuse durable claim-before-send and delivery-unknown behavior from existing Gmail/SMTP sends. An ambiguous provider outcome must not become an automatic second send.
- For an enrolled shared mailbox, preserve `/mail` reads and hand Reply/New message into Clients. Enforce the same fence/claim on every server send path, including stale tabs and legacy routes; no second local send authority remains.
- Ensure messages sent outside Nessie reconcile into the history when the provider supports this; otherwise show the known coverage limitation.
- During staged migration, show authorized other-account history as read-only Handled in Respond. Without a reliable mirror, show an explicit coverage indicator and restricted source link; never imply completeness. Agent context carries these limits and requires escalation when cross-account uncertainty matters. Name the monitor for each account in its current system.
- State that external mail clients/provider apps cannot be fenced by Nessie. Test their sent-message reconciliation and make the coverage boundary explicit in the account's operational handover.
- Exercise duplicate and out-of-order events, edits, deletion, token expiry, rejected credentials, missing callbacks and stale sync checkpoints.
- Fix and test the source-confirmed arrival-event mismatch before reuse: Gmail emits `message.created`, while the current arrival dispatcher filters `message`. [Nessie #899](https://github.com/UnlikeOtherAI/Nessie/issues/899) records the code path and required fan-out regression test; this is not a verified production incident.

**Gate:** the selected test account passes the provider contract and source attribution checks with no accidental live send. Every required provider has an owned implementation plan and a tested capability matrix; dual-running history limits and monitoring are visible to staff and agents.

## Phase 3 — staff queues, responsibility and the existing work system

- Ship ownership views Mine, Unassigned and All plus saved views. Unassigned means no human assignee and no active agent responder; All with an agent-assignee filter exposes agent work. Team, lifecycle, state, due/overdue and Following are filters; Following is a notification subscription, never ownership.
- Keep ownership views separate from state/team/account filters. Prove Search, New message, media reply, follow-up and next-conversation flow before expanding configuration screens.
- Preserve drafts by conversation, reply/note mode and outbound identity through navigation, live updates and contact/source inspection. Collapsing menus must not remove the desktop queue unnecessarily.
- Distinguish relationship owner, current conversation handler, assigned assistant, collaborators and linked Task assignee. Each answers a different question.
- Make claiming and reassignment atomic. Record actor, old/new owner and reason; preserve accountability while another person or agent handles linked work.
- On escalation, atomically pause automation, release the agent, set Needs reply with a reason and notify the named entitled monitor. Assign a configured eligible available human or leave Unassigned; a Task alone cannot satisfy this handoff.
- Reopen previously human-handled work with that person only if still active, entitled and available under existing status; otherwise Unassigned with previous-handler context and monitor alert. Reopening/absence never releases a human takeover pause. Deactivation/removal atomically releases assignments, pauses auto sends and alerts the monitor.
- Cross-team handoff requires recipient conversation access and preserves the original CRM scope. Show a restricted linked profile with request-access, not duplicate/create; new unlinked senders use the endpoint intake team's scope. Do not add a roster or load balancer.
- Use the existing Task service for actionable requests, due dates, priorities, checklists and internal work. Add typed customer/conversation links and a Clients projection, not a duplicate task implementation.
- Initially, staff confirm topic splits and the creation/linking of distinct work when a customer changes subject. An agent can propose the split with evidence; it must not silently reorganise customer history or create parallel commitments from an uncertain interpretation.
- Route an exact provider reply-to to its unique conversation; otherwise use the sole eligible open conversation. Multiple candidates reuse one durable Needs routing conversation per unresolved stream/episode under the configured monitor. Each message retains one obligation; substantive auto sends wait for primary selection. Related links grant no extra send rights.
- After routing all pending messages, close intake but keep its original URL as history with authorized destination links. Messages can reach different conversations, so only a genuine single-survivor merge redirects. Test that old intake, split and task/report links remain truthful.
- Implement the canonical state/obligation table in [Architecture](architecture.md#states-obligations-and-reopening): Needs reply, Waiting on customer, Snoozed until, Resolved, Closed for inactivity, plus the monitored Needs routing conversation. Read/unread, provider receipts and Task completion stay separate. Preserve receipt-based clocks across route/owner/snooze changes and distinct idle-close versus resolution metrics.
- Render internal notes distinctly and submit them to a non-sendable internal write path. Mentions notify only people already entitled to the content.
- Add viewing/composing indicators with expiry, then server-side stale-draft checks. Presence alone does not prevent conflicting replies.
- Before sending, validate the latest relevant message, draft version, chosen account, sender and recipients; show what changed when the draft is stale.
- Follow up is an owner reminder without external sending. Keep scheduled customer messages explicit, fenced and checked against current provider windows/templates at dispatch; Task deadlines remain separate. An internal “Waiting for Maya” dependency never becomes Waiting on customer. Channel semantics must not rely on keyword interpretation.
- Deliver new-unassigned alerts to the configured monitor/team, assignments and customer replies to their current entitled recipients, and send failures to the responsible owner/monitor. Reuse existing notification preferences and native push; test after-hours coverage and subscription removal.
- Implement the kept Phase 0 closing, summary and collaboration behaviors through existing primitives. Resolve outcomes and idle closure remain independent from Task completion.

**Gate:** the selected CRM's human/agent paths work. Staff use Search/New message/lifecycle filters, handle unlinked senders, split and route without broken links, and complete concurrent composing, escalation, reopening, offboarding and restricted cross-team handoff. Canonical states and clocks reconcile; a reminder never sends externally. Shared-mail legacy sends cannot bypass Clients. Native push, coverage and selected closing behavior pass on phone.

## Phase 4 — agents, documentation and operational dashboards

- Reuse existing agent identities, permissions, runs and workflow surfaces. A customer assignment does not itself grant mailbox, knowledge or sending authority.
- Include automatic LLM replies in the first operational agent slice under a new explicit business send authorization; do not impose a blanket draft-only default. Also expose summarise, draft, identify a commitment, suggest links and prepare documentation actions.
- Resolve exactly one responder: human ownership/takeover pause wins; otherwise explicit conversation-agent assignment precedes uniquely resolved channel routing. A customer-assigned agent participates only when routing selects it. Specialists return results without acquiring a second outbound turn.
- Resume auto replies records an explicit handback, revalidates grants/routing, advances the fence and reloads context. Going offline or refreshing policy must not release a human-owned conversation.
- Gate automatic eligibility on validated auto-submitted/list/bulk/delivery-status protocol facts and known own-endpoint/echo IDs. Never use sender-name, “noreply” or content-keyword heuristics. Keep No reply needed as a reviewed disposition with no obligation or response-metric entry. Bound rates/replies per recipient/conversation; exhausted budgets or model-judged lack of progress escalate to the visible human queue.
- Ingest all 46 observed snippets into the retrieval system as versioned, source-linked guidance. Preserve text, scope, provenance and source links, including Productboard links; a link is not proof its target was imported. Crawling every linked document is not part of this planning turn.
- Use semantic retrieval and model judgement to select and adapt snippets. Do not implement keyword-trigger reply rules. Keep evidence, freshness and conflicts visible to the agent; customer-specific material never becomes a global snippet merely because it was helpful once.
- Evaluate automatic replies against the snippet corpus, multilingual/slang/misspelled questions, conflicting or stale guidance, missing evidence, private content and prompt injection. Unsupported questions must follow the configured clarification or handover behavior.
- Bind every new content read to ConsumedSourceSink. Source-derived replies, drafts, tasks, documents and dashboards retain their disclosure basis.
- Present documentation candidates with the source conversation/message, proposed knowledge destination, scope, supporting evidence and a review action.
- Use the existing knowledge lifecycle and versioning. Repeated staff answers can suggest an update to an existing page rather than producing another near-duplicate document.
- Persist source-version-to-outbound-answer references. Add agent-reply and used-source/version Inbox filters and Affected conversations from an existing Docs revision; review/correct through normal conversations, with no automatic mass correction.
- Implement unattended business sending as a deliberate new contract. Scope authorization to the business account, inbox, agent, permitted actions and supervising owner; revocation and human takeover take effect before the next send. Update the shared SMTP approval standard in the same change. Personal Gmail standing grants do not authorise this work.
- Implement Suggested/Linked/Verified with a separate verifier capability, authenticated/trusted confirmation evidence and explicit person versus company fact scope. Imported links are not verified by default; bulk evidence review is not blanket trust. Revalidate after endpoint, relationship or authority changes and before every private send; missing freshness means public guidance/escalation. Test impersonation, scope overreach and revocation between draft and dispatch.
- Surface agent work where staff act: assigned assistant, current action, draft awaiting review, handover request and relevant run outcome beside the customer conversation.
- Build dashboard data sources on authoritative Clients/Task events and reuse the existing dashboard renderer. Dashboards remain project-owned with their existing audience until a deliberate dashboard-home model refactor ships; a Clients doorway must not imply a new tenant-wide dashboard owner or audience. Keep customer work metrics apart from owner-only system telemetry.
- Define response, backlog, resolution and overdue metrics before implementation. Historical import, automated acknowledgement, failed delivery and human reply must have distinct treatment.
- Reports must support trends/comparisons and matching drill-through, rather than charting the same overlapping queue counts again. Surface learning and sources in the existing conversation/document controls.
- Include actionable agent escalation, reopen-after-auto-reply and human-correction measures with matching entitled source/conversation drill-through.

**Gate:** all 46 snippets are imported and evaluated. One agent answers, yields and resumes only through explicit handback; escalation reaches a monitored queue. Protocol-automated senders, echo/reply loops and exhausted budgets do not trigger runaway replies. Verification, person/company scope and stale-proof tests block private disclosure. A corrected source finds its prior answers without mass sending, preserves knowledge audiences and reconciles reports. The selected CRM and Phase 3/4 gates precede the Phase 6 pilot.

## Phase 5 — active broadcast parity

Broadcasts are part of replacement scope. Required campaign parity gates each sending account's cutover; an account confirmed to carry no campaigns may move earlier. Retirement alone is too late to discover that the migrated number can no longer send the team's notices.

- Recreate only the campaign behaviors found in the active operation first; do not build a speculative marketing suite.
- Support reusable audiences and exclusions with preview counts and a reviewed recipient snapshot. A tag change during dispatch must not silently change an approved campaign's audience.
- Preserve consent/suppression provenance and provider-specific eligibility. Imported contacts are not automatically opted in.
- Support the actually used template variants, variables and media with provider validation and visible rendering previews.
- Make sender number/account, scheduled time and timezone unambiguous. Use a controlled test audience before activating production sending.
- Record campaign approval/authority and immutable send inputs; deduplicate recipient operations without claiming universal exactly-once external delivery.
- Provide pause/cancel semantics that distinguish unsent recipients from provider-accepted messages, plus delivery/failure/unknown-state reporting.
- Reconcile billing and recipient outcomes without treating accepted as delivered or read. Retry only outcomes proven safe to retry.
- Keep Respond.io campaign workflows and Nessie campaign workflows from both acting on the same audience/event during overlap.
- Route an exact referenced campaign reply to the customer/account/campaign conversation, creating it once. Unreferenced replies ambiguous with existing topics go to Needs routing under the intake monitor; agents may suggest context but keyword heuristics must not select a destination.

**Gate, per sending account:** staff reproduce every required campaign behavior with a controlled audience, including exclusions, schedule, pause, failure and results. A referenced reply reaches its campaign conversation once; an ambiguous reply is held for routing. This gate passes before that account's production cutover.

## History extraction and its limits

Respond.io documents Contacts, Conversations, Messages and Failed Messages exports. Date-based exports have a maximum 365-day interval, one job runs per workspace, and files remain downloadable for seven days. Conversation exports select by opening time, so counts must not be compared blindly with resolution-date reports. [Data Export](https://respond.io/help/workspace-settings/data-export)

A contact message-history API is now documented, with pagination and outgoing-sender information. Its existence supports an import spike; it does not prove full fidelity for notes, attachments, edits, merged identities or assignment history. Test these separately against representative authorised records. [History API announcement](https://roadmap.respond.io/changelog/retrieve-contact-message-history-via-the-developer-api), [official API walkthrough](https://respond.io/help/reporting-and-analytics/how-to-automate-conversation-qa-using-n8n-and-ai)

The Users report exposes a Comment Log and has a 10,000-row report limit. Respond.io recommends exporting user IDs before users are removed. Preserve this mapping and verify note extraction separately rather than assuming customer-message history includes internal collaboration. [Users report](https://respond.io/help/dashboard-reporting/reports-users)

| Data class | Required migration evidence |
|---|---|
| Contacts, fields, lifecycle and tags | Stable source IDs, field mapping, null handling, merge provenance and count reconciliation. |
| Current owners and teams | Explicit mapping to existing Nessie identities; unmapped records remain visibly unassigned. |
| Messages and conversation periods | Original event order, identifiers, direction, sender provenance and coverage manifest. |
| Notes and assignment history | Demonstrated extraction path and actor mapping; otherwise clearly identified archive coverage. |
| Media and attachments | Successfully retrieved bytes, type/size checks, file identity and retained access boundary. |
| Templates, snippets and broadcasts | Inventoried business behavior and template state; no assumption of cross-product executable export. |
| Workflows | Exported definition where available, then deliberate rebuild and ID mapping into Nessie's engine. |
| External CRM and automation | One declared record authority per UOA org/team, schema/ID mapping and verified upstream/downstream dependencies; connected integrations cannot be discarded because built-in workflows are stopped. |

Workflow JSON is a useful specification: even imports between Respond.io workspaces remove references to unavailable channels, users and teams. It is not a Nessie-compatible executable. [Workflow import/export](https://respond.io/help/workflows/workflows-overview)

If some old material cannot be imported faithfully, show a restricted legacy-history doorway and an explicit coverage statement. Do not invent missing events, silently omit notes, or promise that moving a number moves its history. Retain the source/archive until the remaining gap is consciously accepted.

## Shadowing, webhook entitlement and sending authority

The observed Growth subscription cannot be assumed to provide webhook mirroring. Respond.io documents Developer API on Growth and above, but webhooks on Advanced and above. Confirm the live entitlement and available read endpoints before choosing a bridge. [Developer API](https://respond.io/help/integrations/developer-api), [Webhooks](https://respond.io/help/integrations/webhooks)

Respond.io expects a webhook acknowledgement within five seconds, retries on a short schedule and can drop exhausted events or disable an unhealthy endpoint. A bridge needs durable receipt, idempotent processing, failure visibility and reconciliation; it cannot treat webhook delivery as a complete archive. [Webhook delivery behavior](https://respond.io/help/integrations/webhooks)

Meta's official API collection describes multiple phone-number IDs under a WABA and subscriptions covering its phone numbers. Route by the verified WABA/number identity, not a global default number. A mirrored event may reach more than one system; the migration design must give only one system sending authority for each production account at a time. [Meta numbers](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api?entity=request-13382743-c3aa76a8-be80-43e1-9722-24c5c8fc3fc5), [Meta webhook subscriptions](https://www.postman.com/meta/whatsapp-business-platform/folder/ozgs3jn/webhook-subscriptions)

## Phase 6 — controlled cutover and retirement

The first account cutover is the operational pilot. Its named staff and selected CRM must already pass Phase 3/4, and any required
campaign behaviors must pass Phase 5. Keep one sending authority per account while the remaining accounts stay in Respond; disable
the old account's automation, including AI Assist/external writers where they can send, without assuming other accounts moved too.

1. Reconcile the pilot's history, open conversations, owners, linked work and campaign dependencies. Record the final source checkpoint and any accepted archival gaps.
2. Stop the old channel's sending workflows, broadcasts and AI activity at an agreed checkpoint, then complete a final delta import. An inactive workflow still needs inventory so it is not accidentally reactivated later.
3. Confirm that account's required broadcast parity and closing/call decisions have passed, then move it using the verified provider procedure. Number migration, WABA changes, BSP billing, credit lines and workspace data import are separate operations.
4. Test real inbound routing and authorised outbound delivery through the intended account; verify templates/media and delivery callbacks before expanding.
5. Hand active ownership to Nessie and make the old route visibly read-only for staff. Keep source attribution for messages that arrive late from the overlap period.
6. Repeat for the remaining WhatsApp, email and Instagram accounts. Retain Respond.io until all required channels and active broadcast parity pass.
7. Reconcile remaining history and media, then revoke obsolete tokens/subscriptions and settle provider billing only after the retirement gate passes.

**Pilot exit:** over the Phase 0 agreed duration/sample, reconcile eligible inbound obligations, ownership, delivery outcomes,
notifications, identity verification and required campaigns against source evidence. Meet the recorded delivery/recovery tolerances,
with no access leaks, competing sends or unowned/lost work. Staff demonstrate the cross-system history limitation and agent escalation
for an incomplete customer context before adding accounts.

**Stop/rollback:** on those hard failures or breached agreed tolerances, pause automatic/new outbound work and alert the named owner;
retain intake evidence and account for open obligations. Use the rehearsed provider-specific restoration procedure before re-enabling
Respond as sender. Never reactivate both systems, or advertise immediate rollback after a number/provider change.

Respond.io's migration guidance requires number/account preparation and warns that deleting the existing channel before migration can take it offline. Its offboarding guidance also describes credit-line implications. Use this as a checklist input, not a promise of zero downtime for a different destination. [Number migration and offboarding](https://respond.io/help/whatsapp/phone-number-migration-to-respond-io-whatsapp-business-platform-api)

If Business App coexistence is involved, test it as a separate path. Respond.io documents echo messages but currently says its coexistence integration does not sync contact/message history. [Coexistence](https://respond.io/help/whatsapp/whatsapp-coexistence)

Before provider cutover, rollback means leaving Respond.io authoritative. After number registration/WABA/BSP changes, restoration may require another provider operation. Document that procedure; do not advertise an instant rollback button that cannot exist.

## Final verification and release gate

| Scenario | Required result |
|---|---|
| One customer, two matters and two channels | Independent work/owners, linked history, explicit sender and no forced closure of the other matter. |
| Split, link, merge and full-history deep links | Original conversation IDs stay stable; new split gets a new ID; redirects and history recheck access. |
| Ambiguous inbound messages after a split | One durable monitored intake conversation; one obligation per message; no substantive auto sends before routing. Closing intake preserves its URL and authorized links to every chosen destination. |
| Customer agent, routing agent and human owner conflict | One effective responder; human wins; explicit Resume auto replies creates a fresh authorized handback. |
| Agent handles work, then needs help overnight | All with agent filter finds active work; escalation pauses/releases the agent, sets Needs reply and assigns an eligible available human or Unassigned with monitor alert. |
| Enrolled shared mailbox opened through /mail or an old tab | Reads work; Reply/New enters Clients; every server send obeys the same fence/claim. |
| Multiple WhatsApp numbers and both Instagram accounts | Correct account routing, sender identity and isolation in each direction. |
| Private mail/calendar matches a known customer | No exposure through shared history, search, notifications, exports, AI or knowledge drafts. |
| Two people or an agent compose concurrently | Presence is informative; a stale/conflicting send is stopped server-side. |
| Duplicate, delayed or out-of-order event | No duplicate message, work item, agent run or broadcast recipient send. |
| Provider accepts but response is lost | Visible uncertain outcome and safe reconciliation; no blind resend. |
| Token revoked, callback lost or sync cursor expires | Visible degradation, bounded recovery and current permission checks. |
| Reopen, absence, departure or cross-team handoff | Previous human returns only if active/entitled/available; offboarding releases and pauses atomically. Restricted CRM links keep original scope without duplicate creation; human pauses never auto-resume. |
| Old history imported | Original chronology, visible coverage, no new-message flood or automated replies. |
| Staff answer becomes documentation | Source-linked draft in the right knowledge space, reviewed publication and version history. |
| Snippet-based automatic reply | Correct source retrieval, scoped business send authority, multilingual relevance and no unsupported claim presented as fact. |
| Automated sender, echo, no-reply disposition or prolonged agent exchange | Protocol facts block loops without name/keyword heuristics. A conversation with no remaining obligation/work becomes Resolved / No action required, excluded from customer-resolution/response metrics; reversing the disposition restores original timing. Budgets are bounded and exhaustion escalates. |
| Suggested/imported link or verified person requests company invoices | Only separately verified permitted fact scope unlocks private replies; CRM editing alone cannot verify. Changed links/authority and stale proof fail dispatch checks. |
| Corrected guide has already produced customer answers | Source/version and agent filters find entitled affected conversations; existing Docs opens them for normal review/correction, without automatic mass sends. |
| CRM display projection is stale, deleted or no longer readable | Rows/search/lifecycle counts preserve source freshness, propagate erasure and enforce current access; outages cannot expose formerly entitled data. |
| Selected pilot CRM mode | Live human and agent paths, supported read/link/create, stable scoped IDs and explicit outages pass before real operation. Retirement needs this mode only. |
| Product release: DeepCRM-backed and external CRM scopes | Identical UI on independently configured scopes; one provider per UOA org/team; both real human and agent authority paths pass. |
| Same person appears in two teams or brands | Entitled profiles show their scopes; brands remain filters; no silent identity or permission merge. |
| New sender without a CRM record | General response and Link customer work without manufacturing a duplicate local CRM profile. |
| New work arrives while nobody watches the queue | Named monitor/coverage, entitled notifications and native push work under existing preferences. |
| States, snooze, owner reminder and scheduled customer message | Original response clocks survive routing/snooze; reminders never send; explicit scheduled sends recheck fences/windows; idle closure is not resolution or Task completion. |
| Accounts split across Nessie and Respond during pilot | One sender and named monitor per account; read-only history or honest restricted legacy doorway; agents escalate material cross-account uncertainty and rollback is rehearsed. |
| Required broadcast runs | Correct audience/exclusions, approved identity/template, scheduling, pause and truthful delivery results. |
| Broadcast reply with an unrelated support topic open | Exact campaign reference selects its conversation once; ambiguous context is held for routing. |
| Idle close, outcomes, summaries, collaboration and calls | Every observed behavior has a tested keep/change path or an explicit accepted drop; Tasks remain independent. |
| Desktop and native mobile navigation | Reachable Clients, functional own menu, stable deep links/Back and mailbox doorway. |

Use meaningful package/service tests through the repository's Turbo path with DATABASE_URL set where needed. Add provider contract fixtures for transport/replay; use headless Playwright to visually verify the actual affected UI at desktop and mobile sizes. Validate native shell changes on the platform that owns the native build and record which hosts passed.

Each implementation slice updates the affected standards and documentation, passes the repository's required CI checks, and lands through a green PR. No customer data, credentials, raw exports or durable state belong in a task worktree.

**Retirement gate:** daily work and required campaigns function in Nessie; every account passed its broadcast cutover gate; closing, summaries, collaboration and call/history verdicts are satisfied; import gaps are explicit; provider recovery and delivery pass; old send paths are disabled; the archive works; and intake coverage and channel health have named owners.

**Product release gate:** both supported CRM setup modes pass the same customer journeys on independent scopes, including DeepCRM's
real human MCP invocation path. This broader product gate does not block this operation's pilot or Respond retirement on an unused mode.
