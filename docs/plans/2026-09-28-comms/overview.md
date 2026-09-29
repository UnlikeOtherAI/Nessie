# Clients in Nessie

Status: reviewed product direction; implementation started 28 September 2026.
The [implementation record](implementation.md) distinguishes delivered work from work still in progress. This plan does not authorize a production migration.

## Recommendation

Use **Clients** as the name of Nessie's customer-work section across desktop and mobile navigation.
The user chose this name on 28 September 2026, superseding Communication/Comms. Existing `comms` route and API identifiers remain stable; they are not navigation labels.
Its home is the Inbox, with a dedicated menu, reusable conversation workspace and customer context.
Preserve the existing Mailboxes reader and give it a permanent, obvious doorway in this section.
Use the existing parallel **DeepCRM** service for clients choosing the product-owned CRM experience, or an external CRM such as HubSpot for clients retaining their existing system.
Both modes use the same Nessie interface. Do not build a duplicate CRM database inside Nessie.
DeepCRM remains a separately deployed service, as explicitly chosen by the user. Hosted Nessie connects to the existing hosted DeepCRM. Self-hosted operators install and maintain DeepCRM separately and configure Nessie's connection; Nessie does not bundle or automatically install it.
The selection belongs to the existing UOA organisation/team scope; one selected CRM owns the customer profile there. Brands remain account/routing filters unless they already belong to separate teams.
First release supports either choice during setup, with no live switch for an already populated customer store until its migration contract is implemented.

Replicate the useful working pattern in Respond—queues, clear ownership, timeline, composer, customer context and channel-specific sending—while integrating Nessie's agents, documents, tickets and dashboards.
Do not mechanically copy every screen or treat every catalog integration as a first-release requirement.
Grounded automatic agent replies, human takeover and documentation learning are core scope.
WhatsApp, help email, both Instagram identities and the team's active broadcast work must pass parity checks before Respond is retired.

## Table of Contents

| Chapter | What it answers |
| --- | --- |
| [Respond audit](respond-audit.md) | What is visibly configured and used; every Add Channel and Integrations catalog entry; what is inactive or unverified |
| [Interface](interface.md) | Menu, page layout, routes, desktop/phone behavior, mailbox doorways, ownership and daily journeys |
| [Dashboard](dashboard.md) | The Dashboard landing page, the Dashboard/Inbox/Contacts menu, the overview API and generated customer avatars |
| [Inbox layout](inbox.md) | The compact conversation list with its icon-only remembered sort, the one-row conversation header, message bubbles and the single reply card |
| [Architecture](architecture.md) | DeepCRM/external CRM boundary, existing code reuse, provider streams/topics/tickets, agent authority, learning and safe sending |
| [DeepCRM inventory](deepcrm-inventory.md) | Implemented code in the parallel CRM project and the unfinished Nessie bridge |
| [Customer facade](customer-facade.md) | Implemented customer contracts, CRM selection, live access and provider prerequisites |
| [Contact identities](contact-identities/overview.md) | Channel identities across WhatsApp, Instagram and email, the contact that groups them, merge suggestions, the merge and unmerge acts, and the Contacts section's information architecture |
| [Saved replies](saved-replies.md) | Team Knowledge sources, reviewed staff-answer drafts, published-only picker and selected export import |
| [Delivery](delivery.md) | Parallel workstreams, first usable release, migration limitations, broadcast parity, cutover and acceptance gates |
| [Navigation review](navigation-review.md) | User-job audit, removed planning-language UI, revised navigation and independent review dispositions |
| [Implementation record](implementation.md) | Active implementation boundaries, merged slices, verification and remaining release gates |
| [Facebook and Instagram](meta-channels.md) | Connecting a Facebook Page and its Instagram account, receiving and replying, the reply window, and the screens |
| [Facebook and Instagram contracts](meta-channels-contracts.md) | The shared shapes and the Meta package's API the two chapters are written against |
| [Agents on a channel](meta-channel-agents.md) | Agent access per channel, the Clients tools, automatic replies, takeover and hand-back, and who is told |
| [The universal event trigger](event-triggers.md) | Any part of Nessie fires a named internal event and an agent's `event` trigger wakes it, inside the source's transaction; Clients and public comments bind to it |
| [Event trigger contracts](event-triggers-contracts.md) | The catalogue's TypeScript, the data model and migrations, every schema, signature, route and tool the event-trigger chapter is written against |

The accompanying interactive sketch uses fictional customers and local-only interactions, centered on the observed POS-support work.
It illustrates the proposed interface; none of its displayed operational values describe live Nessie or Respond data.

## Confirmed direction and recommended decisions

The user has explicitly requested:

- A Clients section with its own menu and a reachable mailbox link.
- WhatsApp, email and multiple communication channels/accounts/numbers.
- Visibility into who has picked up each conversation and what people or agents are doing.
- Agents assigned to individual customers, plus learning documentation from staff answers.
- All snippets embedded for LLM-driven automatic replies.
- Both product-owned and external CRM options for clients.
- Reuse of the existing parallel headless CRM project.
- Keep DeepCRM separate; self-hosted operators install it themselves.
- A working interface closely resembling Respond.io, with the Clients menu in the same first column after the global section rail as Channels, Admin and Projects.
- Keep the iPhone's native tab bar, with Clients directly visible and additional destinations in its native More menu. The user accepted More on 28 September 2026.

- Facebook and Instagram as ordinary Clients channels that agents can read and answer, requested on 28 September 2026. The design decisions in [Facebook and Instagram](meta-channels.md) were left to that plan.

The following are recommendations, not recorded user approvals:

- The exact menu grouping and route names below.
- Staff-confirmed topic splitting initially, with agent suggestions.
- A staged migration with one authoritative sender per production account.
- The order of additional, currently unused or unverified channel adapters.

The generic ChatGPT research is an input, not the architecture authority.
Code and live workspace evidence determine reuse and parity.

## Navigation people can find

```text
Global navigation: … Clients …

Clients
  Inbox
    Mine · Unassigned · All · Saved views
  Customers
  Broadcasts
  Mailboxes
  Reports

  Settings
    Channels · Routing & agents · Business hours
    Saved replies · WhatsApp templates · Connected apps
```

Inbox is the daily working surface. Reports remains available when someone needs to make a staffing or service decision.
The nine-destination Work/Improve/Manage menu from the first draft is superseded by this job-based menu.
Knowledge and automation remain existing platform capabilities reached from the work; they do not each earn another permanent Clients destination.
The composer offers Saved replies, an agent answer offers Sources, and a useful staff answer offers Save as reply or Suggest guide update.
Settings exposes only usable setup actions; the research catalog and implementation caveats remain in these documents.
Each capability also has an in-context doorway: sender badge → channel; customer name → customer; linked ticket → existing board work; answer evidence → knowledge; agent identity → existing Designer; delivery failure → account health.

On desktop, use the existing global rail, persistent shared Clients menu, compact conversation queue, timeline/composer and optional customer details, in that order.
The section menu keeps the same position, sizing and chrome as Channels, Admin and Projects. This explicit user direction supersedes the earlier menu-collapse recommendation.
When Inbox is active, its ownership views and saved views appear as contextual menu children; the queue owns search, sort and state/account filters. Do not duplicate the ownership selector.
At narrower desktop widths, customer context uses the shared overlay/nested navigation rather than displacing the menu. Wide layouts may show all usable columns.
On phone, list, conversation and context become successive screens using the existing navigation framework.
The next native build adds Clients. iPhone retains a native five-item tab bar: Channels, Clients, Projects, Knowledge and More. More opens a native action sheet for Admin and Search using the same section routes; the automatic UIKit overflow list cannot fit the shell's compact tab-bar host. The user accepted More. Android keeps six direct icons with labels only when they fit legibly, and iPad keeps all six destinations in its top controls. No destination is removed. Actual routing, Back and overflow behavior require device verification; this is not merely a hosted-web edit.
The plan includes an older-shell doorway and capability negotiation, so users can reach Clients during staged native upgrades.

## How the pieces connect

```mermaid
flowchart LR
  WA[WhatsApp numbers] --> E[Communication endpoints]
  EM[Shared support email] --> E
  IG[Instagram accounts] --> E
  E --> H[Provider history and delivery]
  H --> I[Clients Inbox and topics]
  C[Customer authority: DeepCRM or external CRM] <--> I
  I <--> T[Existing Nessie Tasks]
  I <--> A[Existing agents and specialist teams]
  A <--> K[Versioned knowledge and snippet retrieval]
  I --> L[Permitted staff-answer learning]
  L --> K
  I --> R[Viewer-entitled reports]
  B[Broadcasts] --> E
  B --> I
  M[Existing live Mailboxes reader] -. entitled doorways .-> I
```

Messages retain their provider history. A topic describes the specific matter staff are handling.
An existing Nessie Task owns durable work, deadlines and checklists.
A CRM record identifies the customer; it does not grant access to all their correspondence.
The existing personal live-mail reader stays under its current access and retention contract.

## Concrete journeys

**Support:** a customer contacts the support WhatsApp number about a printer problem.
The queue shows the receiving identity, customer, response owner and next action.
An authorized customer agent retrieves the relevant snippet and maintained procedure, answers within its policy or requests human help, and exposes its evidence to entitled staff.
Take over prevents further undispatched automatic sends; it cannot recall a request already dispatched to the provider.
If engineering work is needed, staff create or link an existing Nessie ticket without losing the conversation context.

**Customer success:** an onboarding agent sees the customer's permitted CRM stage and open work, schedules an authorized follow-up and coordinates specialists.
The customer steward, responding agent and ticket owner remain distinct.
The same customer page works when DeepCRM owns the record or when HubSpot owns it; source and freshness are visible.

**Learning:** a staff answer supplies evidence for an improved troubleshooting procedure.
The learning agent finds the existing page, proposes a sourced revision, distinguishes reusable instructions from private customer details and preserves version history.
Approved guidance becomes retrievable for future automatic replies.
An answer being repeated does not make it correct; unsupported claims and conflicts remain reviewable.

**Broadcast:** staff choose a permitted account and saved audience, review exclusions and the applicable provider template, then schedule or send under the campaign's authorization.
Replies return to the same Inbox with campaign origin intact.
This is replacement scope because the inspected Respond workspace has recent campaign activity.

## Existing foundations versus new work

| Area | What exists | What this plan must add |
| --- | --- | --- |
| Customer backend | DeepCRM generic records, relationships and CRM services in the parallel project | Nessie bridge and user-facing customer facade; alternate HubSpot adapter and explicit authority mapping |
| Mailboxes | Gmail and SMTP/IMAP live account chooser, reader and composer at `/mail` | Permanent Clients doorway; separate authorized shared support-history contract |
| Communication ingestion | Per-user Google/Microsoft/Slack observation/sync models | Shared business endpoints, WhatsApp/Instagram transports and operational Inbox semantics |
| Outbound reliability | Existing Gmail/SMTP draft/claim/approval/delivery-unknown patterns | Shared dispatch contract and provider-specific reconciliation; new scoped business automatic-send authority |
| Agents | Ordinary agents, Designer, grants, runs, delegation and cancellation | Customer/topic bindings, grounded reply policies, takeover fencing and operational status |
| Knowledge | Documents, versions, hybrid retrieval and draft/publication tools | Full snippet import, customer-message provenance, learning policies, correction propagation |
| Work management | Existing project/board Task model | Customer/conversation links and contextual entry points; no duplicate Case engine |
| Dashboards | Project-owned dashboard renderer/designer; HTTP/static sources | Viewer-entitled Clients sources and safe drill-through; keep explicit project ownership initially |
| Navigation | Shared registry, Back, headers, overlays and mobile bridge | Clients section and owned routes; native capability/release work |
| Broadcasts | Respond campaigns observed; Nessie primitives reusable | Audience/template/scheduling/dispatch/result workflow, with account-specific restrictions |

Nessie's Microsoft observation connection does not establish an Outlook mailbox/send surface.
Its Google calendar tools are live operations, not an existing persisted CRM calendar model.
The existing ordinary message/file components do not prove that shared support attachments can already be ingested and sent end to end.
These are implementation gaps to budget explicitly.

## What to take from the pasted research

| Research idea | Decision for this system |
| --- | --- |
| Separate customer, correspondence and work | Adopt; use existing Task for formal work and DeepCRM/external references for customers |
| Tri-pane work interface | Adopt responsively; optional customer panel, sequential phone screens |
| Claims, permissions, audits and reliable delivery | Adopt through existing platform contracts, with provider-specific extensions |
| Incremental migration and source IDs | Adopt; prove export/media/note fidelity before any retirement |
| Build a native customer CRM database | Replace with the existing DeepCRM service and selectable external adapters |
| Email-first rollout | Adjust to actual WhatsApp-heavy support plus email and both Instagram accounts |
| Defer autonomous agents and broadcasts | Reject for this scope: automatic grounded replies are requested and broadcasts are actively used |
| Build new request/task/workflow/knowledge systems | Reuse and extend Nessie's existing systems; avoid duplicate engines |
| Assume calendar/contact/history infrastructure already exists | Qualify against actual code and provider capability tests |

## Delivery order and decisions still needed

Start with contract and portability checks: DeepCRM bridge, CRM authority mappings, existing Make/Zapier/API dependencies, provider access, representative historical records and all snippets.
Build the Clients navigation/history shell and provider paths, then develop staff collaboration and agents/learning together toward the first operational pilot.
The operational pilot starts when the first named account and staff group actually cut over in Phase 6. A test account or read-only shadow is verification, not live replacement.
During staged migration, each account names its sending system and monitoring staff. Legacy history is mirrored only where supported; otherwise expose its entitled Respond doorway and coverage limits, including those limits in agent context.
Broadcast parity is a separate workstream and a gate for each account that uses broadcasts before that account changes sender, as well as a retirement gate.
Each slice includes its UI, in-context doorway, authorization and realistic verification.

If Phase 0 confirms live HubSpot dependencies, retain HubSpot for the first pilot with a narrow working adapter; do not make customer migration a hidden prerequisite for changing the Inbox.
Prove DeepCRM on a separate entitled scope in parallel. The product release supports both CRM choices; this workspace's pilot and Respond retirement require its selected mode, not a migration to both.

Before an operational pilot, settle its first account and the exact autonomous-response/publication policies with the team. The iPhone More presentation is settled; its native verification remains required.
Before cutover, settle data-retention periods, historic media/note coverage and ownership of every external automation.
None of these open details requires creating a second CRM or postponing a usable Clients interface.

## Evidence and limits

The Respond audit is based on inspected UI and sampled records, including a visual scroll to the bottom of Integrations.
It distinguishes configured, observed, available, inactive and unverified features.
The code review covers Nessie's navigation, mail, account projection, connectors, agents, knowledge, tasks and dashboards.
The parallel DeepCRM source was also inspected on its owning Mac; detailed evidence is in the architecture/delivery chapters.
No end-to-end provider send or historical export was attempted during planning.
Provider policy, subscription entitlements, public service availability and migration completeness must be verified at implementation time.
