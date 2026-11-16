# Agent Store — publication, preparation and independent installs

The store publishes a prepared copy of an agent. It never shares the source
agent or lends its authority. In the product the store is called **Agents for
hire**, an agent on it says **Hire me**, and the person's confirming button
says **Hire**; this standard, the routes, the tables and the tool names keep
the name Agent Store. The owning surface is **Admin → Agents → Agents for
hire**; the agent's About page opens its publication or starts **Publish for
hire**. Hired agents show their publication origin there, including incomplete
memory loading. Public submissions are managed in **Admin → Agents for hire
review**.

The agent detail publication read and the publishable-agent picker prepare the
original actor's agent entitlement scope before applying the shared visibility
predicate. This is the same admission used by the Agents list: a newly created
private agent remains readable to its current owner in the selected team
without local UOA membership copies. Copied or revoked authority grants no
read, and authority outages remain retryable.

The [product plan](../plans/2026-10-05-agent-store/overview.md) defines the MVP;
its [delivery checklist](../plans/2026-10-05-agent-store/05-delivery.md) records
verification and implementation decisions. Ratings, payment, cross-installation
distribution and updating an installed agent in place are outside this version.
Agents can search the store and hire from it; see [Agent tools](#agent-tools).

## Authority and visibility

`agentListingVisibleWhere` and its SQL renderer share the same audience arms.
A listed `team` publication is visible only in its publishing team;
`organization` reaches that organisation's teams; `global` reaches signed-in
members of this Nessie instance. A publication is an explicitly exported
catalogue record. Its audience never grants access to its source. Drafts,
management reads, source inventory and installed agents remain team content.

Every selected team comes from the authenticated actor, never a request body.
An invisible listing or an unmanaged version answers 404 on every route,
including item text, picture, install plan and install.

| Operation | Authority |
| --- | --- |
| Browse, listing, published items and picture | The listing visibility predicate; managers may preview their own listing |
| Publish inventory and create draft | Read and edit the source agent in the selected team, and read its Documents home |
| Edit, prepare, publish, take back, discard | Live listing management authority in the publishing team |
| Publish to Public | Organisation owner or admin, followed by super-admin review |
| Install | Visible listed version and permission to create an agent in the selected team |
| "Works here" on a card or page | An agent from the listing in the selected team that the reader may see on the Agents page |
| Load remaining memories | The installing person, with current edit access to that agent in its team |
| Withdraw | Listing manager; organisation administrators may withdraw organisation/public listings from another team |
| Review or remove | The caller's freshly read `User.superAdmin`; an organisation role never substitutes |

Source agents must be ordinary inference agents: built-ins, helpers, external
product agents and machine-bound local agents cannot be published. UOA remains
identity and membership authority. A listing stores stable references; names
of people and organisations are resolved when needed, never copied as profiles.

## What may travel

The two canonical instruction documents, selected text documents with an empty
disclosure basis, this agent's readable procedures/templates/examples/experiences,
team checklist templates and portable schedules may travel. Every selected id
is checked again during collection; invalid selections are refused rather than
silently dropped. Facts and personal preferences stay behind, as do private
source lineage, credentials, conversation history, grants and machine bindings.

`AgentSnapshotConfigSchema` is strict. The installer selects their own model,
name, visibility, tools and connected apps. A recommendation is not a grant.
Tools are bounded by the offered set and the existing protected-policy rule;
app tool ids resolve to the installing team's connections. Only selected apps'
offered operations carry over; destination-only operations and unrelated
default-on apps are disabled. Protected operations require a fresh grant.
Normal builtin defaults remain the ordinary agent baseline. Schedules begin paused.

## Prepared text and checks

The queue job `agent_store.prepare` rewrites pending text and then applies the
structural detectors and model judge. Model output is data; rewrites receive
the same checks as edited text. A failed judge leaves an item unchecked. A
model can add findings but cannot erase structural findings.

The deployment chooses `NESSIE_AGENT_STORE_REVIEW_MODEL`; calls use the existing
Ledger transport and the publisher's attribution. Every invocation is metered
before its answer is parsed. Item writes compare the expected state and digest
under the version lock; a stale preparation cannot overwrite an edit or a
published version.

`agentStoreFindingRequirement` and `evaluateAgentStoreGate` are the shared
contract used by the service and UI:

| Finding class | Team | Organisation | Public |
| --- | --- | --- | --- |
| `block` | fix | fix | fix |
| `identifier` | decide | fix | fix |
| `possible` | note | decide | decide |
| `semantic` | decide | fix | decide |
| `note` | note | note | note |

A **fix** requires editing or excluding the item; instruction documents cannot
be excluded. A **decide** requires an explicit keep decision bound to the exact
prepared digest. An edit invalidates earlier decisions. A **note** is advisory.
Unchecked included items prevent publication.

All public text must pass through that boundary. Item labels derive from
prepared text, document headings join their bodies before rewriting, and change
notes join the listing text that is checked. Folder hierarchy uses neutral
labels. Slugs and picture filenames contain no source names. These rules
prevent original metadata from leaking around an otherwise anonymised body.

Publishing recomputes the gate inside the transaction. It clears source text,
source references and the selection, deletes excluded items, supersedes the
previous published version and freezes the new version. Submission also clears
originals before a reviewer can read it. Returned submissions therefore have no
original-text restart or comparison. A moderation removal requires every later
version to be reviewed, regardless of audience; publishing reads that requirement
under the listing lock.

## Installing and learning

An install creates an independent agent owned by the installer in the selected
team. Instruction and other document versions are `origin: import`,
`trust: unverified_import`, attributed to the installer with an empty disclosure
basis. Pictures are independent copies. No run, mailbox, grant, binding or
membership is copied. Withdrawal does not change already installed agents.

Knowledge and file providers commit their own writes. If setup fails, cleanup
removes only the newly created agent, its Documents homes and private conversation,
then its staged files. It must never detach a Documents home into unowned content.
The final install record, count and audits share a transaction. This compensating
flow is not atomic across a process crash; failures in both setup and cleanup
remain visible in the error.

The install records whether learned memories were selected. Declining them
cannot later become implicit consent through **Load the rest**. Selected memory
items are filed under the new agent through the ordinary thought writer, with
`memory_origin: agent_store_install` and publication item/version references.
Shared agents use their team audience; private agents use their home conversation.
Retries are idempotent per installed agent and publication item, including when
two published items have identical text. A partial failure leaves a usable agent
and a truthful loaded count with a retry action. The origin contract exposes
`canLoadLearned`; the action is offered only to the original installer who
still owns the agent in the selected team, matching the retry service authority.

Memory admission uses the published item as artifact evidence and the existing
`learn` authorization. It creates no alternate recall permission. Recall still
uses the current agent, team, audience and source gates. See
[agent memories](agent-memories.md) and [disclosure boundaries](disclosure-boundaries.md).

## Agent tools

Three builtins in category `agents` let the Head of HR and the Personal
Assistant find and hire a store agent in conversation. They are
`personalAssistantOnly` and `requiresLiveRequester`: the Personal Assistant holds
them, the Head of HR receives them through its derived identity-delegated set
on its own home conversation, and both use them only on a live person's turn.
No other agent can hold them. Each acts as that person, with their live role,
in the run's team as the selected team, and calls the route's own function:

| Tool | Does | Calls |
| --- | --- | --- |
| `agent_store_search` | Lists the store agents the person may see, by free-text query, category and audience, bounded and paged. Each result has its name, role, summary, category, trust, whether it already works here, slug and store link. The result says an empty answer for one phrase is not proof that nothing fits. | `listAgentListings` through `searchAgentStoreForConversation` |
| `agent_store_read` | Reads one listing by slug: description, version, what it comes with by kind, and its hire plan (recommended level, tools offered, apps with their connected state, access still needed, schedules). Says whether the person may hire it. Optionally returns one item's text, bounded. | `getAgentListing`, `listListingItems`, `readListingItemText`, `buildInstallPlan` |
| `agent_store_hire` | Hires it: `worksFor` `me` is `visibility: private`, `team` is `visibility: team`. Omitted choices take the hire dialog's defaults through `resolveAgentInstallChoices`. Returns the new agent's link, where it lives, what it came with and what it still needs. | `installAgentListing`, then `seedAgentStoreMemories` |

An invisible listing answers as missing in every tool, exactly as on its
routes. Tool results carry markdown links (`/admin/agent-store/<slug>`,
`/admin/agents/<id>`), never bare ids. The tools stamp the person's scope as a
consumed source, because "works here" and an app's connected state are read
through their own entitlement.

`seedAgentStoreMemories` (`@nessie/team-admin`) is the one post-install step.
The install route, **Load the rest** and `agent_store_hire` all call it, each
with its own process's thought writer. A hire writes the listing's published
text with an empty basis, like the route. The worker's store dependencies use
the knowledge provider without the run's consumed basis: folding in what the
conversation read would restrict the new agent's own instructions to the
person who hired it.

A hire with schedules needs a signed-in session to run them as
(`captureScheduledLaunchOrigin`, as `agent_trigger_create` captures it). When
the run cannot supply one, `agent_store_hire` hires without the schedules and
says so in its result, rather than failing with
`schedules_need_a_signed_in_session`.

The Head of HR's form chat (`api/src/services/designer.ts`) has a read-only
`agent_store_search` over the same function with the session person's own
entitlement. It cannot hire: when a store agent fits, it links the store page,
where the person presses **Hire me**.

## Audit, alerts and proof

The mutation service writes its audit entry in the state-change transaction,
including for direct service callers. Metadata is identifiers, counts, audience
and digest, never published or source text. A failed audit write rolls back the
mutation. Review submissions and decisions use idempotent `agent_store` alerts;
their reads enforce current reviewer or publishing-team management authority.

The fixture browser suite is `test:e2e:agent-store`; the Apps comparison is
`test:e2e:agent-store:apps`. The [real-stack suite](../testing/agent-store-real.md)
is `test:e2e:agent-store-real`: it drives the real API and embedded worker with
deterministic model responses and checks persisted documents, schedules,
memories, recall, review and cross-organisation installs. A fixture screenshot
proves rendering, not persistence or a live model provider.

Preparation model calls own a referenced per-call deadline, including when a
provider hangs without retaining a socket. Success, failure and job cancellation
clear that timer; timeout still marks the call failed and keeps the gate closed.
