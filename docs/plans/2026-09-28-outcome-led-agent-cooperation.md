# From a business request to finished work

Status: product review and recommended follow-on work, 28 September 2026.
This is not a claim that the Shopify/Meta/Figma workflow is implemented or
that any customer's accounts have been inspected. The specialist runtime is
already built; operating-plan discovery and proposal cards are the current
implementation. This document describes what should follow them.

## Recommendation

Make the primary experience **describe the outcome, review the deliverable**.
Nessie should discover the available systems, propose the smallest useful team,
reuse existing specialists, and coordinate the work. The user can inspect and
edit the team, but should not need to name agents, wire their tools or select
each model before getting value.

The supplied advertisement describes an attractive acceptance scenario:
inspect a Shopify store and its Meta campaigns, compare observed competitor
ads, use a Figma brand kit, create ten new creatives, and place them in the
specified testing campaign for review without starting delivery. Perplexity's
own [Computer introduction](https://www.perplexity.ai/en-GB/hub/academy/what-is-perplexity-computer)
describes orchestration across models and connected tools. It does not, by
itself, verify every vendor-specific step in this advertisement.

Matching the experience requires reliable connections, evidence, asset
handoffs and verified external results as well as delegation. Assigning several
models is only one part of that contract.

## What Nessie has and what remains

| Requirement | Repository evidence | Remaining work |
| --- | --- | --- |
| Reusable specialist teams | `AgentSpecialist`, `AgentDelegation`, [specialist standard](../standards/specialist-teams.md), `worker/src/run/execute/specialist-routing.ts` | Evaluate the model's decomposition and delegation on complete real tasks. |
| Parallel work and dependent stages | Durable assignments, dependencies, automatic returns, isolated threads and family budgets | Present business milestones and resumable deliverables together in the originating task. |
| Different models for different work | Each ordinary agent has its own provider/model or model plan; `packages/team-admin/src/agent-specialist-graph.ts` exposes the choice | Automatic task routing needs capability constraints and measured quality/cost evidence. Current per-agent configuration is not that router. |
| Temporary branches | `delegate`, `history_lookup`, `spawn_subtask` remain available within their authority and nesting limits | Use them for bounded research or variants without leaving a permanent agent for every job. |
| Automatic setup conversation | Designer agent/model/tool/team configuration and handoff already exist; [operating proposals](../standards/agent-design-proposals.md) adds inspection and preview | Preserve the original outcome through setup, connect missing resources in place, then continue into execution. |
| Connected tools | MCP registry, installation, OAuth, tool discovery and grants; `packages/runtime/src/builtin-connector-tools.ts` | No dedicated Shopify/Meta audit or campaign delivery implementation was found. A registry result does not establish installed tools or usable account access. |
| Browser and event work | Granted cloud browsers and executor tools; schedule, interval, event and webhook trigger schemas | Prove login, unattended authority, event delivery and the exact write operation for each actual service. |
| Figma visual context | Figma is suggested in `packages/mcp-manage/src/apps/app-home-suggestions.ts`; generic MCP supports its connection | Remote MCP content currently becomes text in `worker/src/run/tool-dispatch.ts`; `mcp-toolset.ts` does not return attachment-backed `imageRefs`. Close this path so visual results reliably reach vision input. |
| Image generation | Native portrait generation in `packages/team-admin/src/agent-avatar-generation.ts` | General creative generation/editing with reference images, requested dimensions, persistent assets and review is a separate capability. A verified external tool could supply it. |
| Reports and assets | Authorized attachment read/upload, documents, datasets and spreadsheet export | Structured creative packages, asset references between jobs and platform-specific validation/read-back for campaign delivery. |
| Reusable execution | Versioned workflow templates, installations, triggers and runs; sequential Task Sets with pinned inputs and document delivery | Package the successful workflow as an easy reusable recipe. The broader skills marketplace in `docs/skills.md` has no corresponding runtime implementation found in this review. |
| External draft completion | Generic connector/browser execution exists | No dedicated Meta campaign draft pipeline was found. Define and verify the actual remote draft state before claiming delivery. |

Code evidence is from this task's checkout and its specialist-team baseline.
No configured tenant integrations were queried for this review.

## The user journey

1. **Ask for the result in an ordinary conversation.** For example: audit this
   store and campaign over an agreed period, then prepare ten on-brand creative
   tests in the chosen destination. Preserve any accounts, dates, market,
   spend limits and model preferences already given.
2. **Inspect quietly.** Read entitled accounts, projects, agents, brand assets
   and exact tool capabilities. Reuse the user's selected resources. Ask about
   genuinely ambiguous accounts or decisions that materially change the work.
3. **Show one plan card.** The thumbnail shows who does the work, connected
   systems and missing setup. The visible summary names the deliverables,
   destination, date window, action scope and cost limit. Model names and tool
   details are expandable. The default should be a suitable available model
   policy; selecting a model is an optional advanced choice.
4. **Connect only what is missing, in place.** Keep the original job and plan
   while OAuth or browser login completes. A connection already authorized for
   this purpose should be reusable. Connection ownership and agent permissions
   remain separate; the plan clearly shows additional grants it needs.
5. **Run the reviewed scope.** One action can cover the concrete setup and job;
   it should not produce a separate approval for each agent or internal
   assignment. A standing workflow can repeat within its existing authority.
   A material change in destination or action scope needs a revised choice.
6. **Review finished work together.** Show the findings and ten visual previews
   with copy, rationale, source evidence and verified destination links. Let
   the user revise selected items, retry failed items, or keep the arrangement
   for future work. If the request ends at drafts, completion ends there.

Keep these homes: Designer chat for setup, Sub-agents for the reusable roster,
the existing project ticket/checklist for campaign work, project Docs for the
brief and evidence, and attachment surfaces for media. The originating chat
links to them. A new agent-management screen per business workflow would make
the experience harder to learn.

## A small team, with temporary workers

This is a proposed team, not automatically created configuration:

```mermaid
flowchart TD
    lead[Campaign lead]
    analysis[Research and measurement specialist]
    creative[Brand and creative specialist]
    delivery[Campaign delivery specialist]
    lead --> analysis
    lead --> creative
    lead --> delivery
    analysis -.-> research[Temporary research workers]
    creative -.-> variants[Temporary creative workers]
```

Use separate permanent agents when instructions, access, model configuration
or recurring responsibility differ. Reuse one competent specialist for multiple
isolated assignments where appropriate. Ten creative variants are ten outputs,
not a reason to create ten permanent agents. A one-off request can use existing
specialists plus temporary workers; an ongoing marketing operation warrants a
saved team.

The work has dependencies even though its early stages can overlap:

```mermaid
flowchart TD
    brief[Agreed outcome and connected resources]
    brief --> shop[Store performance audit]
    brief --> ads[Own campaign audit]
    brief --> competitors[Observed competitor ads]
    brief --> brand[Brand references and rules]
    shop --> synthesis[Evidence and test hypotheses]
    ads --> synthesis
    competitors --> synthesis
    synthesis --> copy[Copy variants]
    synthesis --> visual[Visual variants]
    brand --> copy
    brand --> visual
    copy --> quality[Brand and technical review]
    visual --> quality
    quality --> export[Create and verify requested remote drafts]
    export --> review[One deliverable pack for the user]
```

This chart describes jobs; it does not imply an agent for every box. The
coordinator owns synthesis and completion, and retries only failed work.

## Engineering work that makes the experience dependable

**Connection readiness.** Extend the existing tool catalogue and connection
services with an operation-level assessment: account/resource, supported read
or write, authorization, last verification, restrictions, and setup doorway.
Distinguish supported, connected, authorized and successfully exercised. Reuse
existing provider services rather than creating a second credential registry.

**Data and evidence.** Persist source snapshots with the period, timezone,
currency, attribution window, requested dimensions and source IDs. Shopify and
Meta figures must not be silently summed as though they share one attribution
model. The system can identify correlations and hypotheses; causal claims need
an appropriate test. Competitor observations retain URLs and observation times.

**Media and handoffs.** Give dependent jobs typed references to versioned
documents, datasets and images, with the existing access and disclosure basis.
Models receive concise instructions and relevant excerpts, while the actual
files remain recoverable. Extend the remote MCP path to materialize supported
media through the shared file service and existing vision-reference path.
Do not duplicate base64 images through every model's conversation or pass
remote result URLs as though they were authorized internal attachments.
Today specialist completion persists `resultText` and dependent dispatch
concatenates it into the next brief (`worker/src/run/delegation/completion.ts`
and `dispatch.ts`). IDs may appear in that text, but there is no typed produced
artifact list. Preserve the existing disclosure lineage while adding one.

**Creative output.** A reusable operation needs reference assets, style and
product constraints, copy, formats and variation count. Save outputs with
their input versions and generation settings. The review checks brand facts,
spelling, image dimensions, links and required destination fields. Use verified
available image services; model brand names in an advertisement are not a
capability or quality test.

**External completion.** Persist the selected destination, exact submitted
payload, idempotency identity and returned remote IDs. Read back the resulting
objects and their delivery state. After a timeout, reconcile before retrying;
do not create duplicate ads. Reopening a job resumes its completed stages.
Draft preparation, paused remote ads and active delivery must remain distinct
states, explained using the actual supported provider behavior.

**Model selection.** First select among eligible tools/models using task
capability, available credentials, privacy constraints, budget and latency.
Then use measured task quality and cost to improve choices. Preserve explicit
user preferences. Allow escalation when evidence or output quality is
insufficient; show the chosen route and reason in details. Do not hard-code
claims such as one vendor always being best at planning or cheapest at research.

## Reusable skills and automatic creation

Keep the concepts clear: an **agent** owns a role and its allowed resources;
a **skill** describes a reusable way to get a result; a **job** is one execution
with specific inputs and outputs. Reuse the existing workflow/task-set/document
primitives where their contracts fit. Do not introduce another scheduler or
parallel workflow engine to implement this experience.

Workflows already support versioned templates, pinned installations, bound
step outputs and triggers (`packages/runtime/src/builtin-workflow-authoring-tools.ts`).
Their steps execute in order; an agent step can invoke a coordinator that fans
out specialists. Task Sets are deliberately sequential record workloads and
already deliver an output document reference to an authorized receiver
(`worker/src/task-sets/delivery.ts`, [artifact contract](../standards/task-set-artifacts.md)).
Use each for that responsibility. A full skills marketplace is a future design,
not a prerequisite for making a useful workflow repeatable.

After a successful run, offer **Use this again**. Its editable recipe records
required capabilities, expected inputs and outputs, specialist roles, work
dependencies, quality checks, action limits and optional activation. It stores
resource references and declared requirements, never copied credentials or
inherited permissions. Next time, re-resolve the references and current access.
The saved team remains inspectable and editable in Sub-agents.

## What the advertisement leaves unproven

- Public competitor ads are examples of what is running, not verified
  competitor sales or profitability. Meta's [Ad Library explanation](https://about.fb.com/news/2019/03/a-better-way-to-learn-about-ads/amp/)
  establishes public active-ad visibility; it does not establish the claim
  that these examples are winners. Coverage and API access require current
  verification for the selected market and source.
- Shopify's [ShopifyQL endpoint](https://shopify.dev/docs/api/admin-graphql/latest/queries/shopifyqlQuery)
  supports tabular analysis but documents access requirements. A Shopify
  connection alone is not proof that the required reports are accessible.
- Figma's [file endpoints](https://developers.figma.com/docs/rest-api/file-endpoints/)
  support authorized file reads and image exports. Nessie must inspect the
  chosen file and preserve the visual data it actually receives.
- Meta's current [official Ad SDK object](https://github.com/facebook/facebook-python-business-sdk/blob/main/facebook_business/adobjects/ad.py)
  distinguishes configured and effective statuses and includes `PAUSED` in its
  status enum. This does not establish that an API-created paused ad is the
  same object as an unpublished Ads Manager draft. Validate the chosen path
  against a real test account; do not silently substitute one for the other.

## Recommended delivery order

1. Finish the current discovery and review-card foundation. Prove setup is
   inspectable, entitled and inert until the reviewed configuration is applied.
2. Build and evaluate one complete workflow: Shopify plus own Meta audit,
   source-linked competitor examples, selected Figma references, ten creatives,
   and verified non-delivering campaign output. If the destination cannot be
   verified, deliver the local pack and state that the remote step is incomplete.
3. Add reusable recipe creation and reconnect/resume flows to that proven path.
   Then test the same experience with project delivery and purchasing tasks to
   ensure it generalizes beyond marketing.
4. Improve automatic model routing using measured outcomes. Track completion
   without intervention, useful outputs per cost, time to review, stale-access
   recovery, duplicated external writes and correctness of final-state claims.

Acceptance should include expired sign-in, revoked access, unavailable image
generation, ambiguous account choice, partial export, callback retry and worker
restart. The live scenario passes only when the person can open every promised
artifact and remote draft and confirm no unintended delivery started. Scripted
tests prove enforcement; live-provider and live-model evaluations prove the
experience advertised.
