# Comms architecture, agents and learning

> Proposed design, 28 September 2026; not a claim of implementation.
> Observed baseline: WhatsApp-heavy work; two WhatsApp connections, email,
> two Instagram connections and active broadcasts. Autonomous AI Agent is inactive; AI Assist snippets and closing summaries are active.

## 1. Build the customer-work layer around the existing platform

Comms owns customer communication, relationship context and the response queue. It reuses the agent
designer, document editor, ticket engine, scheduler, account store and dashboard renderer.

The first useful release includes working agents: triage, summaries, customer assignments, grounded reply
preparation, bounded authorized sends and learning drafts. Agent participation is a central operating
mode, with visible human control; it is not an unimplemented tab reserved for a later phase.

| Existing foundation | Evidence in the repository | Reuse and required extension |
| --- | --- | --- |
| Product-owned headless CRM | [Code-backed DeepCRM inventory](./deepcrm-inventory.md); [Nessie integration plan](../../../docs/plans/2026-08-24-deepcrm-integration.md) | Use existing DeepCRM as the product-owned customer authority, or an external CRM adapter. The Nessie bridge is still work to implement, not existing integration. |
| Connected accounts and live mail | [Connected mailboxes](../../../docs/standards/connected-mailboxes.md); [account guide](../../../docs/connected-mailboxes.md) | Preserve account grants and the canonical `/mail` reader/composer. A Comms doorway does not share a personal account. |
| Provider ingestion | [Prisma schema](../../../api/prisma/schema.prisma), `CommsConnection` and `CommsEvent` | Reuse normalization, cursors, event versions and dedupe where their contracts fit. The existing OAuth connection is per-user, not a shared endpoint. |
| Hosted agent email | [Agent email standard](../../../docs/standards/agent-email.md); `EmailConversation` and `EmailMessage` | Preserve transport-specific mail storage and the internal operations-thread pattern. Do not make email ordinary internal messages. |
| Ordinary agents and reusable teams | [Specialist teams](../../../docs/standards/specialist-teams.md); [relationship services](../../../packages/team-admin/src/agent-specialists.ts) | Reuse agent configuration, grants, execution, delegation, cancellation and durable returns. Add customer/conversation assignments. |
| Documents and knowledge | [Knowledge writer](../../../worker/src/run/pa-tools/knowledge-write.ts); [worker provider](../../../worker/src/run/pa-tools/knowledge-provider.ts) | Reuse drafting, versioning, indexing and provenance. Add an authorized learning process and its customer-source references. |
| Tickets and project collaboration | [Prisma schema](../../../api/prisma/schema.prisma), `Task`; [sales verification](../../../docs/testing/sales-agent-collaboration.md) | Formal work remains an existing Task on an existing board, linked to its customer matters. |
| Playbooks | [Delivery log](../../../docs/plans/2026-08-12-workflows-delivery-log.md) | Reuse the shipped guarded sequence runner and triggers. Richer planned workflow primitives are not existing capabilities. |
| Dashboards | [Dashboard Designer](../../../docs/dashboard-designer.md); [dashboard package](../../../packages/dashboard/src/index.ts) | Reuse widgets, canvas, agent editing and versions. Add explicit internal, viewer-entitled Comms sources. |

## 2. Separate the transport stream, customer matter and formal work

A WhatsApp conversation can contain a sales question, an order problem and a billing question at the same
time. Email thread identifiers are equally poor identifiers for the work: a customer can continue one
matter through a new email or move from WhatsApp to email. No single provider thread should become a
ticket.

| Proposed concept | Owns | Does not imply |
| --- | --- | --- |
| Customer / contact reference | Stable CRM record reference, entitled projection, external identities and Comms relationship links | A duplicate CRM record, Nessie user, UOA member, or organisation-wide access |
| Communication endpoint | One connected WhatsApp number, mailbox or Instagram account; provider capability and team/inbox placement | That all accounts of the same provider have the same capabilities |
| Provider stream | Ordered correspondence addressed through one endpoint, retaining provider identity, native threading and delivery receipts | One issue, one owner forever, or a project ticket |
| Matter | One operational topic with status, current owner, next response obligation and links to relevant messages | A second task, board, checklist or project-work engine |
| Message-to-matter link | Explicit correspondence relevant to that matter, including source stream and message identity | Copying the message or expanding its audience |
| Existing Task | Formal follow-up, checklist, deadline, project ownership and board placement | Replacement of the correspondence history |

Use **conversation** for the familiar inbox presentation and **topic** for the visible split when one
stream contains simultaneous matters. “Matter” is a working domain term, not a required customer-facing
label. Avoid introducing a separate “Request” entity that reimplements tickets.

A newly arriving stream starts with one open topic. An agent may suggest a split; a staff member confirms
the second topic and its relevant message links without moving or rewriting correspondence. Each topic
has its own owner and response state. The customer timeline remains able to show the complete stream.

A topic can span several explicitly linked streams for the same verified customer, and a Task can
reference several topics. Identity linking must be reviewable and reversible; matching a name or an
agent's inference is not enough to silently merge customer records or disclose their histories.

The inbox groups related topics where that helps a person understand the queue. It must expose which
topic a reply advances and prevent two topic owners from concurrently sending incompatible replies
through the same provider stream. Starting formal work uses **Create task** and the existing
project/board picker. A linked Task does not automatically resolve a topic or send a customer reply.
DeepCRM also offers CRM task CRUD. Comms formal work stays authoritative in the existing Nessie Task
service; CRM timelines receive links/activity projections, not a second writable task with competing
state and completion semantics.

**Customer authority is explicit at the configured organisation/team scope:** product-owned **DeepCRM**
or an external CRM such as HubSpot, with no hidden organisation-wide default. Nessie builds no native CRM.
Both options use the same customer UI, stable provider/record references and authorized local projections.
Nessie owns conversation links and operational assignments; the chosen CRM owns its declared profile
fields. Define write-through, field ownership, sync, conflicts, deletion/tombstones, merges and freshness
before enabling a mode. Show stale or rejected writes; never silently create a competing local record.
DeepCRM's UOA organisation/team tenant mapping must match the live caller. Authority changes require an
identity migration preserving history; a CRM company remains a customer business record, never a UOA
organisation or team. The customer facade calls the CRM's public contracts; it never reads its database.
DeepCRM's metadata-defined record types require an explicit mapping to person/company/deal roles in the
UI, not a hardcoded duplicate schema.

## 3. Four different responsibilities, shown separately

1. **Customer steward:** the person accountable for the relationship.
2. **Assigned customer agent:** an ordinary agent responsible for defined
   customer work, with authorized sources, endpoints and escalation rules.
3. **Current topic owner:** the person or agent responsible for its next action.
4. **Live activity:** people viewing or typing and agent runs currently working.

`Agent.ownerUserId` continues to mean the agent's human steward, as required by [agent
ownership](../../../docs/standards/agent-ownership.md). Customer assignment never transfers that
ownership. A staff member opening a conversation does not claim it, and a typing indicator is not an
assignment or a send lock.

Assignments retain authorizer, agent, scope and transition history; reassignment does not copy access. A
customer agent can remain assigned during human takeover.

Reuse the existing agent detail and Designer for instructions, tools, knowledge and specialist teams.
Comms adds an assignment editor and a compact operational view, not another place to independently
configure the same agent.

## 4. Authority belongs to live entitlements and explicit grants

- UOA remains the authority for people, organisations and teams. Communication
  endpoints do not create a parallel organisation or membership hierarchy.
- Personal connected accounts remain personal. Sharing an endpoint is an
  explicit, supported operation with its own grants, never a consequence of
  opening Comms or identifying a customer in someone's mailbox.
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

These rules extend [disclosure boundaries](../../../docs/standards/disclosure-boundaries.md) and
[specialist authority](../../../docs/standards/specialist-teams.md). New Comms source scopes need
explicit audience resolution and propagation through search, summaries, memories, delegated work,
documents and dashboards.

## 5. Endpoint capabilities and reliable sending

Keep provider adapters behind explicit endpoint capabilities: readable history, text/media reply,
attachment types and limits, templates, reply-window status, delivery receipts, edit/delete support,
broadcast eligibility and rate limits. The composer renders the selected endpoint's actual possibilities
and explains a blocked action where the person is trying to perform it.

Multiple WhatsApp numbers and Instagram accounts remain separately named endpoints. Every outbound action
pins the endpoint, recipients, source stream, topic, author, payload revision and authority. Changing the
endpoint is a new decision; an adapter must not silently switch accounts when a send fails.

WhatsApp and Instagram policy details require current primary-provider verification during
implementation. Store provider-derived capability and window facts explicitly instead of assuming email
semantics or freezing today's provider rules into the product plan.

### Human takeover and competing replies

**Take over** atomically assigns the topic to the person and advances its automation/send fence. It
cancels eligible queued agent work and rejects stale draft dispatches. Workers must recheck that fence
immediately before dispatch, not only when generating a draft or opening an approval.

A short, durable dispatch claim also coordinates sends across topics sharing one stream. Model inference
and human typing do not hold that claim. New customer messages and assignment changes invalidate or
visibly stale proposed replies according to their pinned context revision.

An already dispatched provider request may be impossible to retract. The UI must show that distinction
accurately: taking over prevents subsequent sends, but does not claim to unsend a request already
accepted or in flight.

Reuse the email design's durable action identity, exact-content approval, conditional claim and delivery
reconciliation. A network timeout after dispatch is **delivery unknown**, not an invitation to retry and
risk a duplicate. Receipts, retries, dedupe, ordering and reconciliation are adapter-owned facts. Inbound
message IDs are provider-scoped; webhook claims and run wakeup commit together wherever Nessie owns that
transaction.

## 6. Agent operating journeys

**Triage:** on an authorized inbound event, an agent identifies the topic, summarizes the customer need,
proposes or applies permitted assignment and records the next action. Meaning is model-judged;
deterministic code applies structured grants, endpoint bindings, availability and timing constraints.

**Answer automatically:** a new business-send grant names the endpoint, team, agent, authorized sources,
permitted autonomous work and escalation boundary. It is distinct from personal/shared mail's current
send rules. With a valid grant, the agent retrieves grounded evidence and sends an eligible answer
without universal per-message approval. Unsupported, conflicting or stale evidence, revoked authority and
work outside that grant route to a person. Expose the supporting sources and actual send status beside
the correspondence. Only actions requiring a specific decision open an exact-content approval.

**Coordinate:** a customer coordinator delegates bounded work to ordinary saved specialists. Each uses
its own configuration and the original requester's current access. Existing durable delegation preserves
source lineage and returns results for the coordinator to review before communicating externally.

**Escalate:** the agent assigns a person or creates an existing project Task with permitted evidence, an
owner and a concrete next action. The customer conversation shows the linked work and its entitled
status.

**Follow up:** existing triggers wake bounded reminders or customer-success work under an explicit
authorizer. Quiet sweeps update existing status; failure or revoked access reaches the accountable
person's conversation and notifications.

## 7. Turn staff answers into maintained knowledge

**Embed every existing snippet.** The library lists 46 snippets; the first 25 were sampled, including
POS, Inventory, Products and Teams and Productboard links. Import every record's text and topic metadata
under stable IDs and explicit versions; preserve title, link, available authorship and import time.
Verify the full corpus during import. Embeddings supplement retrievable sources; they do not replace them.

Use hybrid lexical/embedding retrieval with source citations, multilingual queries and answers, and the
same live source-access predicates as documents. Incremental edits replace the active version's retrieval
index; deletions and revocation invalidate retrieval promptly. Detect contradictory or stale advice and
abstain/escalate when the available evidence cannot support an answer. Import linked guidance only
through approved, allowlisted source ingestion; storing a URL in a snippet is not permission to crawl it
or grant its audience.

The learning agent also considers staff replies and corrections under an enabled learning policy. It
searches existing guidance before creating an article, separates reusable rules from customer facts, and
prepares a sourced version, a contradiction report or an unsupported-answer flag. Each candidate retains
message references, contributing authors, dates and intended audience. Thread and document doorways
expose the same draft, diff and entitled evidence.

Existing tools support drafts, versions and publication requests. The [worker
provider](../../../worker/src/run/pa-tools/knowledge-provider.ts) stamps consumed-source provenance and
queues embeddings. Successor versions retain predecessor lineage; moving a page cannot clear its original
restrictions.

**Wider publication needs new authorization.** The existing [publication
tool](../../../worker/src/run/pa-tools/knowledge-write.ts) refuses private-conversation-derived drafts
pending exact-content authorization. Learning, writing, publishing to a wider audience and sending
externally are separate grants. Approved imported snippets can ground automatic replies from launch; this
publication gap must not delay all agent answering.

The new publication route pins candidate version, source basis, destination audience and current
authorizer. Define who may authorize reuse of shared customer correspondence. Model-generated
anonymization is not permission, and publication cannot silently discard source restrictions.

Automatic extraction and draft maintenance begin immediately. Standing publication policy, when
implemented, must explicitly cover its sources and audiences and revalidate authority at publication.
Corrections, disputes and revoked access propagate to dependent documents and retrieval with visible
stale/unavailable states. Review uses existing internal conversation approval cards and Personal
Assistant routing, never a separate approvals inbox; see [approval
rules](../../../docs/approval-gating-spec.md).

## 8. Reporting, rollout and verification boundaries

Use the existing DashboardCanvas, widget schema, Designer and versioned deltas. Current sources are
HTTP/static and dashboards require a project. Add named in-process Comms adapters evaluated under the
live viewer, as prescribed by [the internal-source
design](../../../docs/plans/2026-08-13-live-data-dashboards/overview.md). Do not query Nessie's API with
a privileged token or expose generic SQL. Keep reports project-owned and require an explicit project
audience when creating one. Comms exposes entitled project dashboards; a new dashboard home model
requires a separately deliberate refactor, never an implicit bypass.

Define response, waiting, resolution, reopen, business-hours and handoff metrics once. Each explains a
decision and opens an entitled queue through shared navigation. Inference spend and owner diagnostics
keep their operational homes.

Verify provider replay and ambiguous delivery; concurrent takeover/send races; split topics sharing one
stream; live access revocation; personal/shared account isolation; source lineage through delegation and
learning; and metrics against known timelines. Verify the same journeys on desktop and phone, including
the canonical mailbox doorway, before replacing the team's existing workflow.

## 9. DeepCRM implementation evidence and integration gate

The parallel repository was read on `dictator@dictator.local` at `/Users/dictator/Projects/deepcrm.live`,
clean `main` commit `95591e6`. Its stale README is contradicted by implemented code: metadata-defined
object types, attributes, records, links, visibility grants and change history; standard
person/company/deal templates; MCP record CRUD/query/assert operations; activity/timeline/task
operations; and signed webhook delivery with checkpoints. Exact source paths and readiness distinctions
are in the [inventory](./deepcrm-inventory.md).

The existing integration specification is not a working Nessie customer UI. DeepCRM's MCP path verifies
product proof, UOA delegation and bound Nessie invocation provenance. A human UI facade must obtain an
authorized invocation contract; it must never invent an agent or run to satisfy that proof. The
implementation gate includes this human path, source disclosure, MRTR approval continuations and live
tenancy, alongside agent calls through the managed MCP integration. Historical DeepCRM regression results
are not fresh bridge tests.
