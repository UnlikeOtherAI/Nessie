# Clients architecture, agents and learning

> Proposed design, 28 September 2026; not a claim of implementation.
> Observed baseline: WhatsApp-heavy work; two WhatsApp connections, email,
> two Instagram connections and active broadcasts. Autonomous AI Agent is inactive; AI Assist snippets and closing summaries are active.

## 1. Build the customer-work layer around the existing platform

Clients owns customer communication, relationship context and the response queue. It reuses the agent designer, document editor,
ticket engine, scheduler, account store and dashboard renderer.

DeepCRM is a separate service in both hosted and self-hosted deployments. Hosted Nessie uses the existing hosted DeepCRM;
self-hosted operators install DeepCRM independently and configure its endpoint in Nessie. Integration owns the Nessie customer
surface and authenticated API boundary, not installation or a second CRM database. HubSpot remains the alternative authority.

The first useful release includes triage, summaries, customer assignments, grounded automatic replies, human takeover and
learning drafts using the existing agent platform.

| Existing foundation | Evidence in the repository | Reuse and required extension |
| --- | --- | --- |
| Product-owned headless CRM | [Code-backed DeepCRM inventory](./deepcrm-inventory.md); [Nessie integration plan](../../../docs/plans/2026-08-24-deepcrm-integration.md) | Use existing DeepCRM as the product-owned customer authority, or an external CRM adapter. The Nessie bridge is still work to implement, not existing integration. |
| Connected accounts and live mail | [Connected mailboxes](../../../docs/standards/connected-mailboxes.md); [account guide](../../../docs/connected-mailboxes.md) | Preserve account grants and the canonical `/mail` reader/composer. A Clients doorway does not share a personal account. |
| Provider ingestion | [Prisma schema](../../../api/prisma/schema.prisma), `CommsConnection` and `CommsEvent` | Reuse normalization, cursors, event versions and dedupe where their contracts fit. The existing OAuth connection is per-user, not a shared endpoint. |
| Hosted agent email | [Agent email standard](../../../docs/standards/agent-email.md); `EmailConversation` and `EmailMessage` | Preserve transport-specific mail storage and the internal operations-thread pattern. Do not make email ordinary internal messages. |
| Ordinary agents and reusable teams | [Specialist teams](../../../docs/standards/specialist-teams.md); [relationship services](../../../packages/team-admin/src/agent-specialists.ts) | Reuse agent configuration, grants, execution, delegation, cancellation and durable returns. Add customer/conversation assignments. |
| Documents and knowledge | [Knowledge writer](../../../worker/src/run/pa-tools/knowledge-write.ts); [worker provider](../../../worker/src/run/pa-tools/knowledge-provider.ts) | Reuse drafting, versioning, indexing and provenance. Add an authorized learning process and its customer-source references. |
| Tickets and project collaboration | [Prisma schema](../../../api/prisma/schema.prisma), `Task`; [sales verification](../../../docs/testing/sales-agent-collaboration.md) | Formal work remains an existing Task on an existing board, linked to its customer matters. |
| Playbooks | [Delivery log](../../../docs/plans/2026-08-12-workflows-delivery-log.md) | Reuse the shipped guarded sequence runner and triggers. Richer planned workflow primitives are not existing capabilities. |
| Dashboards | [Dashboard Designer](../../../docs/dashboard-designer.md); [dashboard package](../../../packages/dashboard/src/index.ts) | Reuse widgets, canvas, agent editing and versions. Add explicit internal, viewer-entitled Clients sources. |

## 2. Separate the transport stream, customer matter and formal work

A WhatsApp conversation can contain a sales question, an order problem and a billing question at the same time. Email thread
identifiers are equally poor identifiers for the work: a customer can continue one matter through a new email or move from
WhatsApp to email. No single provider thread should become a ticket.

| Proposed concept | Owns | Does not imply |
| --- | --- | --- |
| Customer / contact reference | Stable CRM record reference, entitled projection, external identities and Clients relationship links | A duplicate CRM record, Nessie user, UOA member, or organisation-wide access |
| Communication endpoint | One connected WhatsApp number, mailbox or Instagram account; provider capability and team/inbox placement | That all accounts of the same provider have the same capabilities |
| Provider stream | Ordered correspondence addressed through one endpoint, retaining provider identity, native threading and delivery receipts | One issue, one owner forever, or a project ticket |
| Operational conversation | One topic with a stable ID, status, owner, next response obligation and relevant message links | A provider stream, second task engine or customer-wide case |
| Message-to-conversation link | One primary response context plus optional related-topic references, retaining source identity | Another response obligation, send authority, message copy or wider audience |
| Existing Task | Formal follow-up, checklist, deadline, project ownership and board placement | Replacement of the correspondence history |

**One Inbox row is one operational conversation, equivalent to one topic.** Its stable ID owns `/comms/conversations/:id`. A
staff-confirmed split allocates a new ID and preserves the original ID and its links. Linking changes neither ID. A deliberate
merge retains audited redirects, checked against current access; an old link never silently selects another topic. Complete
provider history opens at `/comms/conversations/:id/history/:streamId`, preserving the operational conversation.

A conversation may link several streams for the same verified customer. A new stream starts with one conversation. After a split,
an exact provider reply-to reference routes to its unique conversation; otherwise a single eligible open conversation receives the
message. If several remain possible, reuse one normal, durable **Needs routing** conversation per unresolved stream/episode,
coordinated by its configured intake monitor. Each pending message has one reply obligation; substantive automatic sends wait.
A person chooses each message's primary conversation; agents may suggest, and related-topic links grant no extra send rights.
Close intake only after all pending obligations are routed. Its original URL remains routing history with entitled destination
links, including when different messages went to different conversations. Redirect only a genuine merge with one survivor.

A structurally referenced broadcast reply resolves to the customer/account/campaign conversation, creating that conversation once
if needed. Without an exact reference, ambiguous replies follow Needs routing; keyword matching never guesses whether they concern
the campaign or another open issue.

Starting formal work uses **Create task** and the existing project/board picker. Tasks can link several conversations; closing
either never closes the other implicitly. DeepCRM's task CRUD receives only stable references/activity projections: existing
Nessie Task remains the formal work authority.

### States, obligations and reopening

| State | Obligation and clock | Transition and measurement |
| --- | --- | --- |
| Needs reply | At least one eligible inbound message needs an answer; show the oldest outstanding receipt time. | A substantive accepted outbound answer satisfies the messages it addresses; remaining obligations keep this state. Failed/unknown sends do not count as replies. |
| Waiting on customer | Our answer/request was sent and no customer-response obligation remains. | A new eligible customer reply returns to Needs reply; measure customer waiting separately from staff response time. |
| Snoozed until | A named owner, reason and wake time hide the conversation from their active queue, retaining any unanswered obligation. | Wake restores its prior open state, Needs reply when an obligation remains; a new eligible inbound returns to Needs reply. Snoozing never resets receipt time or erases response delay. |
| Resolved | Staff or an authorized agent records an outcome and no outstanding obligation. | A new eligible inbound message reopens; count customer resolution/reopen separately from the No action required outcome below. |
| Closed for inactivity | The deliberately retained idle policy closes the active queue entry; it does not assert an answer or resolution. | Preserve unanswered history and idle-close counts; new eligible inbound reopens without completing any Task. |
| Needs routing | A normal durable conversation holds each pending message's single obligation under the monitor. | Routing moves each obligation to its selected primary; preserve original receipt time and the intake route as described above. |

Response duration runs from the original eligible inbound receipt to the first substantive accepted response covering it; keep
provider delivery outcome separate and show later failure. Automated acknowledgements, imports and reviewed **No reply needed**
messages do not start or satisfy this measure. Additional inbound messages keep their own timestamps; assignment, routing and
snooze never restart them. Business-hours calculations use the explicit coverage calendar alongside elapsed time, not an invented SLA.
No reply needed is an auditable, reversible message disposition, not a conversation state; excluded messages create no obligation.
When it leaves a conversation with no obligation or other active work, use Resolved with outcome **No action required**, excluded
from customer-resolution and response metrics. Keep the disposition reviewable; never leave an empty Needs reply row.
Reversing an incorrect disposition restores the original receipt time. Import processing is inert; cutover carries existing open
obligations and their timestamps rather than issuing them again as new work.

**Follow up** schedules an owner reminder only, with no external send. A **Scheduled customer message** is a separate explicit
operation that rechecks sender, recipients, authority, context, fence and provider window/template eligibility at dispatch.
Formal deadlines stay in Task. An internal dependency such as “Waiting for Maya” is a note/linked task, never Waiting on customer.

**First-release CRM authority is exactly the UOA (organisation, team) pair:** one selected provider, DeepCRM or an external CRM
such as HubSpot, for that scope. Both modes are available at setup. The chosen provider owns each complete CRM profile; hybrid
per-field authority is out of scope. Local conversation links, assignments and read state remain Clients facts, not competing CRM
fields.

Record identity includes provider connection, UOA organisation/team and provider record ID. Show all profiles the viewer may
access with their scopes labelled; no silent cross-team merge or profile deduplication. Brands are endpoint/routing filters, not
tenants. Linking identities needs evidence and review and never merges permissions. Preserve DeepCRM's compound tenancy; do not
change it to org-only.

Define schema mapping, allowed writes, sync/conflict handling, deletion, merges and freshness for each adapter. The customer
facade calls public CRM contracts, never its database. CRM companies are business records, never UOA organisations. New senders
may remain minimal endpoint identities: staff and agents can give general guidance before Link customer without fabricating a CRM
record.

Inbox rows, search and lifecycle filters use a minimal governed, read-only display projection: scoped record key, display name,
company label, lifecycle, CRM owner and visibility metadata; Clients adds its own verification level. It is fed through authorized
CRM contracts/change feeds, never the CRM database, and is not editable or a second record authority. Retain source version,
freshness and deletion/merge markers; exclude sensitive attributes. Counts intersect conversation and current CRM entitlements.
An outage may show a truthful stale label only while current access can still be proved; otherwise hide protected fields/counts.
Cached visibility never substitutes for a current access decision, and an outage cannot widen access.

Populated-scope authority switching has no live first-release control. A later migration must prove ID mapping, write pause,
reconciliation, link preservation, cutover and rollback before it becomes usable.

## 3. Four different responsibilities, shown separately

1. **Customer steward:** the person accountable for the relationship.
2. **Assigned customer agent:** an ordinary agent responsible for defined
   customer work, with authorized sources, endpoints and escalation rules.
3. **Current topic owner:** the person or agent responsible for its next action.
4. **Live activity:** people viewing or typing and agent runs currently working.

`Agent.ownerUserId` continues to mean the agent's human steward, as required by [agent
ownership](../../../docs/standards/agent-ownership.md). Customer assignment never transfers that ownership. A staff member opening
a conversation does not claim it, and a typing indicator is not an assignment or a send lock.

Assignments retain authorizer, agent, scope and transition history; reassignment does not copy access. A customer agent can remain
assigned during human takeover.

Exactly one effective responder is resolved for each conversation. Human ownership or takeover pause wins; otherwise an explicit
conversation-agent assignment precedes uniquely resolved channel routing. A customer-assigned agent is eligible only when routing
explicitly selects it; specialists return results to the coordinator and gain no competing outbound turn.

**Resume auto replies** is an explicit handback event: revalidate routing and grants, choose the agent, advance the send fence and
read fresh context. Going offline, a timeout or a background policy refresh does not release a human-owned conversation. Display
the resolved responder beside the conversation.

**Unassigned** means no human assignee and no active agent responder. Agent-handled conversations appear in All with an agent
assignee filter; no permanent extra ownership view is needed. Escalation atomically pauses automation, releases the agent responder,
sets Needs reply with a visible reason and alerts the entitled named monitor. Assign a configured available human if eligible;
otherwise leave it Unassigned. A linked Task never replaces this queue landing.

New work uses the endpoint's intake team and its explicit routing. On reopening previously human-handled work, retain that person
only while active, entitled and available according to existing status; otherwise make it Unassigned, show “Previously handled by”
and notify the monitor. Neither reopening nor absence resumes a human takeover pause. Deactivation/removal atomically releases
affected assignments, pauses automatic sending, records the handoff and alerts the monitor. No new roster or load balancer is implied.
Cross-team handoff requires the receiver's conversation access and preserves each CRM link's original scope. A restricted existing
link shows its restriction and access-request doorway; it must not offer clone/Create customer as an access workaround. New unlinked
senders use the endpoint intake team's CRM scope for deliberate link/create actions.

Reuse the existing agent detail and Designer for instructions, tools, knowledge and specialist teams. Clients adds an assignment
editor and a compact operational view, not another place to independently configure the same agent.

## 4. Authority belongs to live entitlements and explicit grants

- UOA remains the authority for people, organisations and teams. Communication
  endpoints do not create a parallel organisation or membership hierarchy.
- Personal connected accounts remain personal. Sharing an endpoint is an
  explicit, supported operation with its own grants, never a consequence of
  opening Clients or identifying a customer in someone's mailbox.
- Read, assign, reply, configure automation, manage endpoints and publish
  knowledge are distinct capabilities. A readable agent is not automatically
  an agent the caller can enlist; a readable endpoint is not send authority.
- List all records the caller may see, then apply their explicit filters.
  Do not silently narrow by the project/team claim attached to their session.
- Customer identity, notes, message bodies, attachments, snippets, search,
  exports, realtime payloads and agent tools use the same domain predicates.
  A shared customer profile must not leak summaries of private correspondence.
- Queued work retains its authorizer and rechecks live authority before
  execution and each external effect. Revocation stops pending work and removes
  inherited access, including the authority of a deactivated staff member.
- New source reads enter the existing consumed-source sink in the same change.
  A customer assignment never permits a reply to disclose another customer's
  information or a private employee conversation.
- Automatic customer-specific CRM/ticket replies require a verified link between the exact receiving
  customer endpoint and that record, checked again before dispatch. A suggested match gets public
  guidance or human escalation; readable private context alone is not authority to reveal it.

These rules extend [disclosure boundaries](../../../docs/standards/disclosure-boundaries.md) and [specialist
authority](../../../docs/standards/specialist-teams.md). New Clients source scopes need explicit audience resolution and propagation
through search, summaries, memories, delegated work, documents and dashboards.

### Customer endpoint verification

| Level | Evidence and allowed disclosure |
| --- | --- |
| Suggested | A possible match only; general/public guidance, no private account facts. |
| Linked | An explicit record association used for entitled staff context; automatic external replies still use public guidance only. |
| Verified | An authorized verifier records evidence tying this exact endpoint to a CRM identity and the permitted person/company fact scope; automatic private replies stay within that scope and live source access. |

Verification is a distinct capability; CRM write access alone does not grant it. Accept an authenticated customer identity mapped
to the CRM, or confirmation through a previously trusted record endpoint/authorized customer administrator. Merely controlling a
phone/email or matching a stored value is insufficient. A verified person does not inherit company billing or other company facts;
the verifier records that authority separately. Keep verifier, evidence reference, scope, time and revocation history.
Imported associations start Linked. Bulk review may validate specific scoped evidence sets, but an import is never blanket trust;
only reviewed, auditable prior proof can establish Verified. Endpoint, relationship or CRM-authority changes revoke/revalidate the
affected proof. Recheck the link, scope and evidence freshness immediately before dispatch; when freshness cannot be established,
give public guidance or escalate rather than sending private data automatically.

## 5. Endpoint capabilities and reliable sending

Keep provider adapters behind explicit endpoint capabilities: readable history, text/media reply, attachment types and limits,
templates, reply-window status, delivery receipts, edit/delete support, broadcast eligibility and rate limits. The composer
renders the selected endpoint's actual possibilities and explains a blocked action where the person is trying to perform it.

Multiple WhatsApp numbers and Instagram accounts remain separately named endpoints. Every outbound action pins the endpoint,
recipients, source stream, topic, author, payload revision and authority. Changing the endpoint is a new decision; an adapter must
not silently switch accounts when a send fails.

WhatsApp and Instagram policy details require current primary-provider verification during implementation. Store provider-derived
capability and window facts explicitly instead of assuming email semantics or freezing today's provider rules into the product
plan.

An enrolled shared-mail account remains readable in `/mail`, but Reply and New message hand off to Clients. Server-side legacy and
current send paths cross the same conversation fence and dispatch claim; a stale tab cannot bypass enrollment. Out-of-band
provider sends reconcile where supported, with known coverage limits. Nessie cannot fence sends made directly in another mail
client or provider application.

### Human takeover and competing replies

**Take over** atomically assigns the topic to the person and advances its automation/send fence. It cancels eligible queued agent
work and rejects stale draft dispatches. Workers must recheck that fence immediately before dispatch, not only when generating a
draft or opening an approval.

A short, durable dispatch claim also coordinates sends across topics sharing one stream. Model inference and human typing do not
hold that claim. New customer messages and assignment changes invalidate or visibly stale proposed replies according to their
pinned context revision.

An already dispatched provider request may be impossible to retract. The UI must show that distinction accurately: taking over
prevents subsequent sends, but does not claim to unsend a request already accepted or in flight.

Reuse the email design's durable action identity, exact-content approval, conditional claim and delivery reconciliation. A network
timeout after dispatch is **delivery unknown**, not an invitation to retry and risk a duplicate. Receipts, retries, dedupe,
ordering and reconciliation are adapter-owned facts. Inbound message IDs are provider-scoped; webhook claims and run wakeup commit
together wherever Nessie owns that transaction.

## 6. Agent operating journeys

**Triage:** on an authorized inbound event, an agent identifies the topic, summarizes the customer need, proposes or applies
permitted assignment and records the next action. Meaning is model-judged; deterministic code applies structured grants, endpoint
bindings, availability and timing constraints.

**Answer automatically:** a new business-send grant names the endpoint, team, agent, authorized sources, permitted autonomous work
and escalation boundary. It is distinct from personal/shared mail's current send rules. With a valid grant, the agent retrieves
grounded evidence and sends an eligible answer without universal per-message approval. Unsupported, conflicting or stale evidence,
revoked authority and work outside that grant route to a person. Expose the supporting sources and actual send status beside the
correspondence. Only actions requiring a specific decision open an exact-content approval.

Inbound eligibility first checks validated protocol facts: auto-submitted/list/bulk flags, delivery-status message types and known
own-endpoint/echo identifiers. These cannot trigger an automatic reply loop. Never infer eligibility from sender names, “noreply”
strings or content keywords; meaning and progress remain model-judged. Triage can record reviewed No reply needed without a response
obligation. Each grant bounds automatic replies/rates per recipient and conversation, including consecutive replies; exhaustion or
model-judged lack of progress uses the same visible human escalation. A new inbound message cannot bypass those budgets.

**Coordinate:** a customer coordinator delegates bounded work to ordinary saved specialists. Each uses its own configuration and
the original requester's current access. Existing durable delegation preserves source lineage and returns results for the
coordinator to review before communicating externally.

**Escalate:** apply the atomic queue landing above, with evidence and a concrete next action. Create an existing project Task only
when formal work is needed; the conversation still shows its human/Unassigned responsibility and the linked work's entitled status.

**Follow up:** existing triggers deliver owner reminders; customer-success work and scheduled external messages need their own
explicit authority. Quiet sweeps update existing status; failure or revoked access reaches the accountable person's notifications.

Every endpoint names its intake team, monitor and coverage policy. Reuse notification preferences and native push for new
unassigned work, assignments, customer replies and send failures; determine current recipients by entitlement. Follow
subscriptions affect notifications, never ownership or send authority.

## 7. Turn staff answers into maintained knowledge

**Embed every existing snippet.** The library lists 46 snippets; the first 25 were sampled, including POS, Inventory, Products and
Teams and Productboard links. Import every record's text and topic metadata under stable IDs and explicit versions; preserve
title, link, available authorship and import time. Verify the full corpus during import. Embeddings supplement retrievable
sources; they do not replace them.

Use hybrid lexical/embedding retrieval with source citations, multilingual queries and answers, and the same live source-access
predicates as documents. Incremental edits replace the active version's retrieval index; deletions and revocation invalidate
retrieval promptly. Detect contradictory or stale advice and abstain/escalate when the available evidence cannot support an
answer. Import linked guidance only through approved, allowlisted source ingestion; storing a URL in a snippet is not permission
to crawl it or grant its audience.

The learning agent also considers staff replies and corrections under an enabled learning policy. It searches existing guidance
before creating an article, separates reusable rules from customer facts, and prepares a sourced version, a contradiction report
or an unsupported-answer flag. Each candidate retains message references, contributing authors, dates and intended audience.
Thread and document doorways expose the same draft, diff and entitled evidence.

Existing tools support drafts, versions and publication requests. The [worker
provider](../../../worker/src/run/pa-tools/knowledge-provider.ts) stamps consumed-source provenance and queues embeddings.
Successor versions retain predecessor lineage; moving a page cannot clear its original restrictions.

**Wider publication needs new authorization.** The existing [publication
tool](../../../worker/src/run/pa-tools/knowledge-write.ts) refuses private-conversation-derived drafts pending exact-content
authorization. Learning, writing, publishing to a wider audience and sending externally are separate grants. Approved imported
snippets can ground automatic replies from launch; this publication gap must not delay all agent answering.

The new publication route pins candidate version, source basis, destination audience and current authorizer. Define who may
authorize reuse of shared customer correspondence. Model-generated anonymization is not permission, and publication cannot
silently discard source restrictions.

Automatic extraction and draft maintenance begin immediately. Standing publication policy, when implemented, must explicitly cover
its sources and audiences and revalidate authority at publication. Corrections, disputes and revoked access propagate to dependent
documents and retrieval with visible stale/unavailable states. Review uses existing internal conversation approval cards and
Personal Assistant routing, never a separate approvals inbox; see [approval rules](../../../docs/approval-gating-spec.md).

Retain source-version-to-outbound-answer references. Inbox filters for replies by an agent and “used source/version” let a supervisor
find past answers; **Affected conversations** on the existing document revision opens that entitled filter. Correct guidance stops
future bad retrieval, while staff review/correct affected customers through normal conversations. Never send mass corrections
automatically merely because a source changed.

## 8. Reporting, rollout and verification boundaries

Use the existing DashboardCanvas, widget schema, Designer and versioned deltas. Current sources are HTTP/static and dashboards
require a project. Add named in-process Clients adapters evaluated under the live viewer, as prescribed by [the internal-source
design](../../../docs/plans/2026-08-13-live-data-dashboards/overview.md). Do not query Nessie's API with a privileged token or
expose generic SQL. Keep reports project-owned and require an explicit project audience when creating one. Clients exposes entitled
project dashboards; a new dashboard home model requires a separately deliberate refactor, never an implicit bypass.

Define response, waiting, resolution, reopen, business-hours and handoff metrics once. Each explains a decision and opens an
entitled queue through shared navigation. Agent escalation, reopen after an automatic reply and human correction identify work to
review using the same source/agent filters. Inference spend and owner diagnostics keep their operational homes.

The operational pilot is the first named account's Phase 6 cutover after staff, agent, selected-CRM and its campaign gates pass.
During account-by-account migration, each endpoint has one sending system and a named monitor. Other accounts' authorized history
is read-only and labelled Handled in Respond; if mirroring is unavailable, show the coverage gap and restricted source doorway.
Agents receive the same coverage limits and escalate cross-account uncertainty rather than assuming a complete customer history.

Verify provider replay and ambiguous delivery; concurrent takeover/send races; split topics sharing one stream; live access
revocation; personal/shared account isolation; source lineage through delegation and learning; and metrics against known
timelines. Verify the same journeys on desktop and phone, including the canonical mailbox doorway, before replacing the team's
existing workflow.

## 9. DeepCRM implementation evidence and integration gate

Read-only evidence: `dictator@dictator.local:/Users/dictator/Projects/deepcrm.live`, clean `main` at `95591e6`.
Implemented metadata/records, links, visibility, templates, history, MCP CRUD, activities/tasks and signed webhooks contradict its
stale README. The [inventory](./deepcrm-inventory.md) records exact source paths and implementation versus readiness.

The integration specification is not a working customer UI. MCP verifies product proof, UOA delegation and bound invocation
provenance; human UI actions need a valid contract, never an invented agent/run. Prove human and agent calls, source disclosure,
MRTR approval continuations and live tenancy through the managed integration.
Historical DeepCRM regression results are not fresh bridge tests.
