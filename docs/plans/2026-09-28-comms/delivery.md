# Comms delivery, migration and acceptance plan

Status: proposed delivery sequence, based on the inspected workspace and source audit on 28 September 2026. This document authorises no live channel changes, exports, messages or campaign sends. Phases have evidence gates rather than estimated dates.

## Outcome and scope

Replace Respond.io only when staff can run the actual customer operation from Nessie: WhatsApp, help email, both Instagram accounts, assignment and handover, customer history, and the broadcast workflows the team actively relies on. Merely receiving a message in a new inbox is not replacement readiness.

The observed connection inventory is two WhatsApp entries, including one labelled Testing and one support number; one help email; and two Instagram entries. Names, addresses, phone numbers, credentials and customer content are intentionally excluded here. An entry in Settings is evidence of configuration, not proof that every transport or feature works.

The inspected workspace shows Growth. Its workflow configuration includes draft/stopped work and its AI Agents setup is inactive; AI Assist has snippets enabled and outside knowledge disabled. HubSpot, Make, Zapier and Developer API are Connected, and a Draft response field suggests a possible external draft-generation path. These are evidence of configuration, not proof of execution. Active broadcast use is a migration dependency and must be supported before Respond.io is retired.

Build the smallest complete path through the existing platform. Comms adds channel accounts, external conversations, customer identity links and collaboration state. The built-in customer experience uses the existing sibling DeepCRM service; it does not rebuild contacts/companies in Nessie. Actionable customer requests extend and link Nessie's existing Task/board system; they do not create a separate Case engine, competing task state machine or second assignment directory.

## Delivery dependencies

Phases 3 and 4 are parallel implementation workstreams, not successive product releases. Their gates both precede the first usable operational rollout: staff collaboration and automatic grounded agent replies ship together. Read-only import and shadowing are verification stages, not a substitute for that first operational slice.

| Workstream | Depends on | Evidence needed to progress |
|---|---|---|
| Navigation and mailbox doorway | Existing navigation framework | Comms can be opened from desktop and mobile; Mailboxes opens the existing mail surface. |
| Customer identity and history | DeepCRM/external CRM authority, entitlements, channel-account identity | Same customer can have several verified endpoints without merging access. |
| WhatsApp transport | Meta/BSP ownership and number configuration | Test endpoint receives, sends and reports delivery under the right number. |
| Email collaboration | Shared business-mail retention decision | Business mail imports correctly; existing personal mail remains private. |
| Instagram transport | Each account's verified API/permission setup | Both accounts pass inbound, outbound, attachment and recovery checks. |
| Staff work queues | Conversation identity plus Task links | Assignment, handover, waiting and next action work without a parallel task engine. |
| Agent assistance and knowledge | Source provenance and tool access | Drafts and documentation retain source links and permitted audiences. |
| Broadcast parity | Channel capability, audience and sender authority | Required campaign flows pass scheduling, consent, delivery and failure tests. |
| Provider cutover | Pilot gates plus import reconciliation | One sending authority per migrated number/account; open work is accounted for. |
| Respond.io retirement | All required providers and active broadcast parity | No operational dependency or unaccepted history gap remains. |

## Phase 0 — establish the migration contract

1. Confirm which WhatsApp entry is appropriate for a pilot, what the Testing entry actually connects to, and whether it is a real business number or Meta-issued test resource. Do not migrate or delete it merely because of its label.
2. Record each channel's provider resource ID, connection mode, owner, inbox audience, sender identity and currently required message types in a restricted operational inventory.
3. For WhatsApp, distinguish WABA, business phone-number ID, BSP/credit line, number registration and any Business App coexistence. These are different migration decisions.
4. For Instagram, inspect each account independently: business/account linkage, granted API permissions, webhook configuration, supported reply/media actions and any review requirements. Do not infer support from the other account.
5. Capture required broadcast behavior: channels, audience selection, exclusions, templates, scheduling, ownership, approval, pause/cancel, delivery visibility and retry rules. Record dependencies without copying customer lists into this plan.
6. Map Respond.io users and teams to existing Nessie users/teams. Preserve historical actor IDs even when someone is inactive; do not make an old staff member the current owner by accident.
7. Support the user's selected CRM model: each tenant chooses the built-in experience backed by existing DeepCRM or an external CRM as authoritative, behind the same customer UI. Record field ownership, external IDs, sync direction, conflict rules and provider outage behavior; do not dual-write authoritative fields without a defined contract. Nessie Organization remains the tenant, never the customer's company.
8. Decide which shared business-mail accounts may be imported and retained. Existing private connected mail is not silently promoted to a shared customer store.
9. Inventory external automation behind Connected HubSpot, Make, Zapier and Developer API, including the Draft response field. Trace inbound/outbound webhooks, polling, triggers, writers and credentials with their owners; an inactive built-in workflow does not prove automation is absent.
10. Preserve the integration catalogue as extension seams: scheduling (Cal.com, Calendly, Google Calendar), CRM (HubSpot and gated Salesforce), automation (n8n, Make, Zapier), ads (Meta/TikTok), developer API/webhooks/Dialogflow and Sheets/SDK/MCP. Availability in the catalogue is not evidence that each is configured or required for launch.

**Gate:** a signed-off capability matrix says what the team uses, what was only configured, what is deferred and what must work before retirement. Every required capability names its UI home and an in-context doorway.

### Existing headless CRM integration gate

The sibling is `dictator@dictator.local:/Users/dictator/Projects/deepcrm.live`. Its actual code implements generic records, schema metadata, person/company/deal templates, links, notes, timelines, tasks, search, merge, pipelines, compliance, files/events and HMAC webhooks. Its README's old “no code yet” line is stale; the Nessie-side integration remains a plan in the inspected checkout. See [cross-repository evidence](deepcrm-inventory.md).

- Prove live service readiness and the Nessie bridge separately; historical deployment/test evidence is not a current end-to-end pass.
- Reuse the authenticated MCP boundary and UOA org/team mapping. The Comms customer facade must not access DeepCRM's database or invent an unauthenticated CRM REST surface.
- Prove both agent calls and human UI actions under real user authority. The existing product provenance contract must not be satisfied by fabricating an agent/run identity for a human click.
- Install or map the appropriate live schema deliberately, discover it through MCP, and preserve DeepCRM visibility and attribute sensitivity. A built-in customer page is a view over CRM records, not a second record owner.
- Resolve task overlap explicitly: Nessie Task remains the operational work authority; DeepCRM's existing task/activity capability receives a stable link/projection where useful, never an independent completion/assignment state.
- Exercise external-CRM mode through the same facade with explicit record/field authority. An external connection can coexist with DeepCRM without allowing two systems to claim the same authoritative field.

## Phase 1 — navigation, foundations and faithful read-only history

- Add Comms to the shared navigation framework with its own contextual menu. Reuse the existing mail page under Mailboxes; existing mail links remain canonical and usable.
- Establish explicit account/endpoint identity: provider, provider account, business number/mailbox/Instagram account, connection reference, entitled team and available capabilities.
- Separate external conversation from customer identity and linked work. A customer can have multiple simultaneous conversations and multiple existing Task records.
- Add source references to imported records: source system, workspace, channel, contact/conversation/message identifiers, event time and import time.
- Preserve channel-specific threading and sender provenance. A current assignee is not the author of every message on that conversation.
- Implement customer/contact endpoint association conservatively. Suggestions remain suggestions until reliable evidence or a human links them; merge operations preserve provenance and never merge permissions.
- Add bounded history import with checkpoints, coverage dates, per-resource errors and a visible distinction between missing history and an empty conversation.
- Keep imported events inert: no customer replies, new-work notifications, broadcast sends, follow-up runs or historical SLA inflation.
- Import attachments only through the existing FileService with the original audience. A metadata row or remote URL is not proof that the file's durable bytes are available.
- Verify account disconnect, team removal and employee deactivation revoke relevant reads, searches, downloads and agent access live.

**Gate:** a read-only sample presents a truthful, permission-correct history with an explicit completeness report. The team can open Comms and reach Mailboxes on desktop and mobile.

## Phase 2 — real provider paths, with a capability-based pilot

The recommended pilot is read-only shadow operation where the provider and subscription actually permit it. Respond.io remains the sole sender during that stage. If safe mirroring is unavailable, use a separate controlled number/account or an offline history sample; do not silently switch production callbacks to obtain test traffic.

| Provider | Build and prove | Keep explicit |
|---|---|---|
| WhatsApp | Inbound events, outbound operations, templates, supported media, delivery states, reconnect/replay and number selection. | Service-window/template restrictions, account quality, number-specific authority and provider uncertainty. |
| Help email | Historical/incremental import, sent-mail reconciliation, threading, reply/reply-all, attachments and failure handling. | Existing SMTP/IMAP is live/no-store today; shared retention is a deliberate new policy. |
| Instagram account A | Its own connect, receive, reply, supported media and reconnect path. | Actual provider permissions and capabilities, not a generic social-channel promise. |
| Instagram account B | The same contract exercised under its distinct resource identity. | No credential, recipient or webhook routing crossover between accounts. |

- Reuse the existing communications credential coordinator and provider registry. Extend the account projection rather than creating another settings/credential system.
- Keep the connector layer responsible for authentication, transport, normalisation and synchronization. Classification and routing decisions belong to agents/workflows.
- Reuse durable claim-before-send and delivery-unknown behavior from existing Gmail/SMTP sends. An ambiguous provider outcome must not become an automatic second send.
- Ensure messages sent outside Nessie reconcile into the history when the provider supports this; otherwise show the known coverage limitation.
- Exercise duplicate and out-of-order events, edits, deletion, token expiry, rejected credentials, missing callbacks and stale sync checkpoints.
- Verify the observed arrival-event mismatch before reuse: Gmail emits `message.created`, while the current arrival dispatcher filters `message`. Treat this as a readiness defect to test, not a proven production incident.

**Gate:** the selected pilot passes the provider contract and source attribution checks with no accidental live send. Every required provider has an owned implementation plan and a tested capability matrix.

## Phase 3 — staff queues, responsibility and the existing work system

- Ship the operational inbox with Mine, Unassigned, Team, Waiting and overdue/next-action views over entitled records.
- Distinguish relationship owner, current conversation handler, assigned assistant, collaborators and linked Task assignee. Each answers a different question.
- Make claiming and reassignment atomic. Record actor, old/new owner and reason; preserve accountability while another person or agent handles linked work.
- Use the existing Task service for actionable requests, due dates, priorities, checklists and internal work. Add typed customer/conversation links and a Comms projection, not a duplicate task implementation.
- Initially, staff confirm topic splits and the creation/linking of distinct work when a customer changes subject. An agent can propose the split with evidence; it must not silently reorganise customer history or create parallel commitments from an uncertain interpretation.
- Keep read/unread, provider read receipt, conversation handling, waiting and Task completion separate. Closing work must not delete provider messages.
- Render internal notes distinctly and submit them to a non-sendable internal write path. Mentions notify only people already entitled to the content.
- Add viewing/composing indicators with expiry, then server-side stale-draft checks. Presence alone does not prevent conflicting replies.
- Before sending, validate the latest relevant message, draft version, chosen account, sender and recipients; show what changed when the draft is stale.
- Add follow-up and handover flows through existing scheduling and notifications. Channel semantics must not rely on keyword interpretation of customer messages.

**Gate:** staff complete a real controlled support/sales scenario, including two independent matters for one customer, simultaneous composers, handover, waiting internally and customer follow-up. Mobile flows pass the same authority checks.

## Phase 4 — agents, documentation and operational dashboards

- Reuse existing agent identities, permissions, runs and workflow surfaces. A customer assignment does not itself grant mailbox, knowledge or sending authority.
- Include automatic LLM replies in the first operational agent slice under a new explicit business send authorization; do not impose a blanket draft-only default. Also expose summarise, draft, identify a commitment, suggest links and prepare documentation actions.
- Ingest all 46 observed snippets into the retrieval system as versioned, source-linked guidance. Preserve text, scope, provenance and source links, including Productboard links; a link is not proof its target was imported. Crawling every linked document is not part of this planning turn.
- Use semantic retrieval and model judgement to select and adapt snippets. Do not implement keyword-trigger reply rules. Keep evidence, freshness and conflicts visible to the agent; customer-specific material never becomes a global snippet merely because it was helpful once.
- Evaluate automatic replies against the snippet corpus, multilingual/slang/misspelled questions, conflicting or stale guidance, missing evidence, private content and prompt injection. Unsupported questions must follow the configured clarification or handover behavior.
- Bind every new content read to ConsumedSourceSink. Source-derived replies, drafts, tasks, documents and dashboards retain their disclosure basis.
- Present documentation candidates with the source conversation/message, proposed knowledge destination, scope, supporting evidence and a review action.
- Use the existing knowledge lifecycle and versioning. Repeated staff answers can suggest an update to an existing page rather than producing another near-duplicate document.
- Implement unattended business sending as a deliberate new contract. Scope authorization to the business account, inbox, agent, permitted actions and supervising owner; revocation and human takeover take effect before the next send. Update the shared SMTP approval standard in the same change. Personal Gmail standing grants do not authorise this work.
- Surface agent work where staff act: assigned assistant, current action, draft awaiting review, handover request and relevant run outcome beside the customer conversation.
- Build dashboard data sources on authoritative Comms/Task events and reuse the existing dashboard renderer. Dashboards remain project-owned with their existing audience until a deliberate dashboard-home model refactor ships; a Comms doorway must not imply a new tenant-wide dashboard owner or audience. Keep customer work metrics apart from owner-only system telemetry.
- Define response, backlog, resolution and overdue metrics before implementation. Historical import, automated acknowledgement, failed delivery and human reply must have distinct treatment.

**Gate:** the 46-snippet corpus is ingested and retrieval evaluated; an authorised agent answers a controlled customer thread automatically, hands over when required, and proposes a source-linked knowledge update without widening its audience. Human takeover stops autonomous sends. Dashboard totals reconcile to the queues they open. This gate and Phase 3's staff-work gate are both required before operational rollout.

## Phase 5 — active broadcast parity

Broadcasts are part of replacement scope because the team uses them. Do not defer them past Respond.io retirement simply because the pasted research treats marketing as optional.

- Recreate only the campaign behaviors found in the active operation first; do not build a speculative marketing suite.
- Support reusable audiences and exclusions with preview counts and a reviewed recipient snapshot. A tag change during dispatch must not silently change an approved campaign's audience.
- Preserve consent/suppression provenance and provider-specific eligibility. Imported contacts are not automatically opted in.
- Support the actually used template variants, variables and media with provider validation and visible rendering previews.
- Make sender number/account, scheduled time and timezone unambiguous. Use a controlled test audience before activating production sending.
- Record campaign approval/authority and immutable send inputs; deduplicate recipient operations without claiming universal exactly-once external delivery.
- Provide pause/cancel semantics that distinguish unsent recipients from provider-accepted messages, plus delivery/failure/unknown-state reporting.
- Reconcile billing and recipient outcomes without treating accepted as delivered or read. Retry only outcomes proven safe to retry.
- Keep Respond.io campaign workflows and Nessie campaign workflows from both acting on the same audience/event during overlap.

**Gate:** staff reproduce their required campaign end to end with a controlled audience, including exclusion, scheduling, pause, failure and result review. Provider-specific restrictions are exercised, not represented only in UI copy.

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
| External CRM and automation | Declared field authority, ID mapping and verified upstream/downstream dependencies; connected integrations cannot be discarded because built-in workflows are stopped. |

Workflow JSON is a useful specification: even imports between Respond.io workspaces remove references to unavailable channels, users and teams. It is not a Nessie-compatible executable. [Workflow import/export](https://respond.io/help/workflows/workflows-overview)

If some old material cannot be imported faithfully, show a restricted legacy-history doorway and an explicit coverage statement. Do not invent missing events, silently omit notes, or promise that moving a number moves its history. Retain the source/archive until the remaining gap is consciously accepted.

## Shadowing, webhook entitlement and sending authority

The observed Growth subscription cannot be assumed to provide webhook mirroring. Respond.io documents Developer API on Growth and above, but webhooks on Advanced and above. Confirm the live entitlement and available read endpoints before choosing a bridge. [Developer API](https://respond.io/help/integrations/developer-api), [Webhooks](https://respond.io/help/integrations/webhooks)

Respond.io expects a webhook acknowledgement within five seconds, retries on a short schedule and can drop exhausted events or disable an unhealthy endpoint. A bridge needs durable receipt, idempotent processing, failure visibility and reconciliation; it cannot treat webhook delivery as a complete archive. [Webhook delivery behavior](https://respond.io/help/integrations/webhooks)

Meta's official API collection describes multiple phone-number IDs under a WABA and subscriptions covering its phone numbers. Route by the verified WABA/number identity, not a global default number. A mirrored event may reach more than one system; the migration design must give only one system sending authority for each production account at a time. [Meta numbers](https://www.postman.com/meta/whatsapp-business-platform/documentation/wlk6lh4/whatsapp-cloud-api?entity=request-13382743-c3aa76a8-be80-43e1-9722-24c5c8fc3fc5), [Meta webhook subscriptions](https://www.postman.com/meta/whatsapp-business-platform/folder/ozgs3jn/webhook-subscriptions)

## Phase 6 — controlled cutover and retirement

1. Reconcile the pilot's history, open conversations, owners, linked work and campaign dependencies. Record the final source checkpoint and any accepted archival gaps.
2. Stop the old channel's sending workflows, broadcasts and AI activity at an agreed checkpoint, then complete a final delta import. An inactive workflow still needs inventory so it is not accidentally reactivated later.
3. Move one production number/account at a time using its verified provider procedure. Number migration, WABA changes, BSP billing, credit lines and workspace data import are separate operations.
4. Test real inbound routing and authorised outbound delivery through the intended account; verify templates/media and delivery callbacks before expanding.
5. Hand active ownership to Nessie and make the old route visibly read-only for staff. Keep source attribution for messages that arrive late from the overlap period.
6. Repeat for the remaining WhatsApp, email and Instagram accounts. Retain Respond.io until all required channels and active broadcast parity pass.
7. Reconcile remaining history and media, then revoke obsolete tokens/subscriptions and settle provider billing only after the retirement gate passes.

Respond.io's migration guidance requires number/account preparation and warns that deleting the existing channel before migration can take it offline. Its offboarding guidance also describes credit-line implications. Use this as a checklist input, not a promise of zero downtime for a different destination. [Number migration and offboarding](https://respond.io/help/whatsapp/phone-number-migration-to-respond-io-whatsapp-business-platform-api)

If Business App coexistence is involved, test it as a separate path. Respond.io documents echo messages but currently says its coexistence integration does not sync contact/message history. [Coexistence](https://respond.io/help/whatsapp/whatsapp-coexistence)

Before provider cutover, rollback means leaving Respond.io authoritative. After number registration/WABA/BSP changes, restoration may require another provider operation. Document that procedure; do not advertise an instant rollback button that cannot exist.

## Final verification and release gate

| Scenario | Required result |
|---|---|
| One customer, two matters and two channels | Independent work/owners, linked history, explicit sender and no forced closure of the other matter. |
| Multiple WhatsApp numbers and both Instagram accounts | Correct account routing, sender identity and isolation in each direction. |
| Private mail/calendar matches a known customer | No exposure through shared history, search, notifications, exports, AI or knowledge drafts. |
| Two people or an agent compose concurrently | Presence is informative; a stale/conflicting send is stopped server-side. |
| Duplicate, delayed or out-of-order event | No duplicate message, work item, agent run or broadcast recipient send. |
| Provider accepts but response is lost | Visible uncertain outcome and safe reconciliation; no blind resend. |
| Token revoked, callback lost or sync cursor expires | Visible degradation, bounded recovery and current permission checks. |
| Staff member leaves or team access changes | Access revoked, active work accounted for and historical authors retained. |
| Old history imported | Original chronology, visible coverage, no new-message flood or automated replies. |
| Staff answer becomes documentation | Source-linked draft in the right knowledge space, reviewed publication and version history. |
| Snippet-based automatic reply | Correct source retrieval, scoped business send authority, multilingual relevance and no unsupported claim presented as fact. |
| DeepCRM-backed versus external CRM tenant | Identical customer UI, one declared record authority, stable links and explicit sync conflicts/outages. |
| Required broadcast runs | Correct audience/exclusions, approved identity/template, scheduling, pause and truthful delivery results. |
| Desktop and native mobile navigation | Reachable Comms, functional own menu, stable deep links/Back and mailbox doorway. |

Use meaningful package/service tests through the repository's Turbo path with DATABASE_URL set where needed. Add provider contract fixtures for transport/replay; use headless Playwright to visually verify the actual affected UI at desktop and mobile sizes. Validate native shell changes on the platform that owns the native build and record which hosts passed.

Each implementation slice updates the affected standards and documentation, passes the repository's required CI checks, and lands through a green PR. No customer data, credentials, raw exports or durable state belong in a task worktree.

**Retirement gate:** the team can perform its observed daily operation and required broadcasts entirely in Nessie; import coverage and remaining history gaps are explicit; every required provider has passed recovery and delivery checks; old sending paths are disabled; the archive is usable; and someone owns ongoing channel health.
