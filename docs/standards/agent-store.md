# Agent Store — publication, preparation and independent installs

The store publishes a prepared copy of an agent. It never shares the source
agent or lends its authority. The owning surface is **Admin → Agent Store**;
the agent's About page opens its publication or starts **Publish**. Installed
agents show their publication origin there, including incomplete memory loading.
Public submissions are managed in **Admin → Agent Store review**. The agents
Nessie itself offers on the store's shelf are [agent templates](agent-templates.md),
which a platform superuser edits and publishes on their own page.

The review queue is the parent of a submission. Header Back pops the
previous queue entry, keeping **Decided** or **Waiting**, even when a
submission has disappeared. A direct submission link with no previous
queue or status returns to **Waiting**. Posting a decision also returns
to **Waiting**. Exercise the shell ledger at both widths with
`AGENT_STORE_STEPS=review` and `test:e2e:agent-store`.

In the review detail, only `in_review` is waiting. A rejection or request
for changes has no approval date. Show the version's outcome in the notice
and **Checks**. Reserve the public review mark and date for an approval.
On web, iOS and Android compare Refund Desk while waiting, Price Watcher
after rejection, Contract Reader after approval and Refund Desk returned
for changes (`review=decided` in the fixture). Only the first offers actions.

Count an instruction towards approval when the reviewer opens it and its text
loads. Opening from **Checks** counts too. In the review fixture set
`review=retry` and start on **Decided**. Retry the queue, switch to **Waiting**,
retry Refund Desk and open the kept finding under **Checks**. Open the other
instruction. Approval stays disabled until Retry loads the failed text.
No read or retry sends a decision. A missing submission still offers Back.

The sender and organisation names are independently nullable. Show only
the supplied names and keep the submission date and version when neither
is available (`review=unnamed`). The person who submitted the version will
see a review note even if their name is absent. Use the version's own
`publishedAt` for publication claims. Until publication, show its model
and level without saying it is published, even if a prior version is live.

If Browse fails, Retry requests the same audience, category and search.
Keep the chosen category selectable even when the response has no counts.
Do not present a previous filter's results as the answer to a failed read.
Yours, the publisher's agent picker and What's inside retry their own reads
in place. Retrying a read never submits an install or a publication.

The agent detail publication read and the publishable-agent picker prepare the
original actor's agent entitlement scope before applying the shared visibility
predicate. This is the same admission used by the Agents list: a newly created
private agent remains readable to its current owner in the selected team
without local UOA membership copies. Copied or revoked authority grants no
read, and authority outages remain retryable.

Ratings, payment, cross-installation
distribution, agent tools and updating an installed agent in place are outside
this version.

## Authority and visibility

`agentListingVisibleWhere` and its SQL renderer share the same audience arms.
A listed `team` publication is visible only in its publishing team;
`organization` reaches that organisation's teams; `global` reaches signed-in
members of this Nessie instance. A publication is an explicitly exported
catalogue record. Its audience never grants access to its source. Drafts,
management reads, source inventory and installed agents remain team content.

### Interfaces

A listing reaches only teams of its publishing team's interface (`work` or
`family`, read once per request by `readAgentStoreReader`). A family reads only
its own team's listings, at every audience: Nessie's family recruits
([Nessie recruits](nessie-recruits.md#audience)) and the helpers that family
made are its whole store. A work team reads the arms above minus every listing
a family published, so a family's public listing never reaches a work team and
a work team's never reaches a family. `agentListingVisibleWhere` and
`agentListingVisibleSql` take that reader (`AgentStoreReader`), so a visible
read cannot be written without it; management candidates stay pinned to the
publishing team and need no interface.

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
team checklist templates and portable schedules may travel. The publisher can
select eligible team-wide schedules they can access and their own eligible
private schedules. See [trigger visibility](trigger-visibility.md). Every selected id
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

An Add link opens the same dialog as the listing. Check the published
status and the viewer's right to add agents before preparing the form.
On a shelf card the install plan supplies that decision. Only then load
the personal model options and team levels. A failed read offers Retry
in place. A successful empty list still means no choices from that source.
The form starts once all three reads succeed. A missing or unshared listing
keeps the same explanation for both cases.

An install creates an independent agent owned by the installer in the selected
team. Instruction and other document versions are `origin: import`,
`trust: unverified_import`, attributed to the installer with an empty disclosure
basis. Pictures are independent copies: the listing's stock portrait in the
installing team's style, drawn once when it was listed, else the publisher's
own picture ([agent portraits](agent-portraits.md)). No run, mailbox, grant, binding or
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

## Audit, alerts and proof

The mutation service writes its audit entry in the state-change transaction,
including for direct service callers. Metadata is identifiers, counts, audience
and digest, never published or source text. A failed audit write rolls back the
mutation. Review submissions and decisions use idempotent `agent_store` alerts;
their reads enforce current reviewer or publishing-team management authority.

The fixture browser suite is `test:e2e:agent-store`. Its listing checks open
Release Notes Writer from the Team filter and Refund Desk from its direct
address. Each listing has its own instructions and install plan. The install
journey checks that a direct `?add=true` link opens the form once, replaces
the instruction with `?install=<slug>`, and returns to the listing on Cancel
without submitting. The Apps comparison is
`test:e2e:agent-store:apps`. The [real-stack suite](../testing/agent-store-real.md)
is `test:e2e:agent-store-real`: it drives the real API and embedded worker with
deterministic model responses and checks persisted documents, schedules,
memories, recall, review and cross-organisation installs. A fixture screenshot
proves rendering, not persistence or a live model provider.

Preparation model calls own a referenced per-call deadline, including when a
provider hangs without retaining a socket. Success, failure and job cancellation
clear that timer; timeout still marks the call failed and keeps the gate closed.
