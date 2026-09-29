# Existing DeepCRM: cross-repository evidence

Read-only inspection on 28 September 2026. No source, deployment configuration, credentials or production data were changed. No tests were rerun; this is an implemented-code inventory, not a current end-to-end readiness certification.

## Exact project and status

- Project: `dictator@dictator.local:/Users/dictator/Projects/deepcrm.live` on the user's macOS machine.
- Inspected Git revision: `95591e6` (`Merge agent-tables cross-link`); `git status --short` was empty.
- No `deepcrm.live` directory was found under `C:\Users\ondre\Projects`. Targeted Windows sibling checks did not identify Kelpie, Selkie or Water as the CRM.
- Root README names DeepCRM as the headless, agent-native CRM and points to `docs/brief.md`, `docs/schema-engine.md`, `docs/mcp-surface.md` and `docs/spec/nessie-integration.md`.
- Its README also retains an August “documentation complete, no code yet” statement. Actual source and later test evidence contradict that old status; do not use it to describe present implementation.

## Implemented data and capabilities

Paths below are relative to the verified macOS project root.

| Capability | Code evidence | Meaning for Clients |
|---|---|---|
| Generic runtime CRM schema | `packages/db/prisma/schema.prisma`: ObjectType 282, Attribute 314, RelationType 375, Record 544, RecordLink 624. | Reuse the record/schema engine; no new Nessie customer/company tables as a competing source of truth. |
| People, companies and deals | `docs/spec/templates/standard_crm.json`: person 6, company 192, deal 407, person_works_at relation 579; template application is in `packages/schema-engine`. | Customer identity is a configured CRM object model. Discover the live installed schema instead of hardcoding unverified attributes. |
| Record writes and retrieval | `api/src/mcp/tools/records.ts`; services `records.ts`, `record-read.ts`, `record-query.ts`, `bulk-assert.ts`. | Create/update/assert/query/count/bulk-get and sync-safe upsert paths exist, including versions and idempotency. |
| Links and record history | `api/src/services/links.ts`, `record-history.ts`, `merge.ts`, `duplicates.ts`. | Preserve employment/relationship history and merge provenance rather than hand-maintaining arrays of IDs. |
| Activities, notes and timelines | `api/src/mcp/tools/activity.ts`; services `activity.ts`, `timeline.ts`. | Link Clients activity to CRM history through existing services; internal notes and external messages retain distinct meanings. |
| Existing CRM tasks | `api/src/mcp/tools/activity.ts` registers `crm_task_create`, `crm_task_update`, `crm_tasks_list`; service `tasks.ts`. | A second work system already exists across products. Decide authority explicitly: Nessie Task owns Clients operational work; CRM gets references/projections, not another editable state. |
| Sales/commercial semantics | Pipeline/Stage schema 405/429, stage history 597; `api/src/mcp/tools/pipeline.ts`; `docs/plans/08-hubspot-crm-compatibility.md`. | Reuse existing pipeline capability where needed; the HubSpot comparison is a semantic benchmark, not proof of a live HubSpot sync adapter. |
| Files, behavioral events, suppression | FileObject/FileLink schema 906/929; EventType/Event 952/974; SuppressionEntry 736; `api/src/services/files-events.ts`, `compliance.ts`. | Reuse customer facts and compliance semantics without treating all transport payloads as CRM records. |
| Search, quality and export | `api/src/mcp/tools/search.ts`, `quality.ts`, `io.ts`; matching/search/merge worker services. | Useful existing primitives; capabilities remain policy-gated rather than open to any Clients viewer. |

The generic physical schema is intentional. Customer company records are not DeepCRM Organization rows: those belong to its UOA-derived tenant boundary. Template-defined service tickets, leads or commercial records should not be mistaken for new physical tenancy models.

## Implemented authority boundary

`packages/mcp-inbound/src/authenticate.ts` implements three proofs for product calls: registered app key, short-lived UOA delegation and app context. The context is checked against the delegation subject and, for tool calls, the expected tool/argument hash binding. `X-Nessie-Context` is the Nessie alias of the product context header.

`api/src/services/tenancy.ts` resolves the UOA organisation/team pair, creates matching tenant rows and seeds policies/system template for a new team. Team movement is represented as an explicit reparent job. Tenancy is derived from the authenticated principal, not caller-supplied record arguments.

`api/src/services/record-visibility.ts` queries tenant-scoped team records, creator-private records and explicit human visibility grants. Hidden records return NOT_FOUND, and merge redirects recheck the survivor's visibility. Policy and sensitive-attribute redaction add further checks; a Clients assignment must not bypass them.

Direct human MCP authentication is a separate optional path in the authenticator. Before implementing the Clients UI facade, demonstrate how a human click preserves human authority through MCP; do not fabricate agent/run provenance to make an existing agent-only invocation shape pass.

DeepCRM deliberately has no general CRM-data REST API. Its architecture requires clients to speak MCP, with narrow file/export routes. Nessie can expose its own browser facade backed by that authenticated MCP service; it should not query the DeepCRM database or add a duplicate CRM implementation.

## Implemented events and synchronization seams

`api/src/services/webhooks.ts` implements owner/policy/approval checks, safe destination validation, encrypted webhook secrets, subscribing-human identity and a starting feed sequence. `worker/src/deliver/targets/webhook.ts` sends the JSON batch with timestamp-bound HMAC-SHA256 and delivery/webhook identifiers.

The authoritative protocol is `docs/spec/events.md`: per-team ordered sequence, `crm_changes_since`, current visibility/sensitivity filtering, retry/checkpoint rules, and `record.erased` consumer obligations. New webhooks begin at the current sequence rather than replaying history. A webhook is a change notification; privileged values must be fetched under a real principal.

Clients must retain a durable cursor, verify signatures, deduplicate and propagate erasure to its permitted projections. It must not interpret an external CRM outage as permission to create a second authoritative customer record.

## Nessie integration is unfinished in the inspected source

DeepCRM `docs/spec/nessie-integration.md` and Nessie `docs/plans/2026-08-24-deepcrm-integration.md` define a managed team-scoped MCP instance, projected `mcp_crm_*` tools, app/delegation/context proofs, explicit destructive/structural grants, approval continuation and a rolling change digest.

DeepCRM `docs/plans/06-deploy-and-integrate.md` marks T46 complete specifically as an integration specification, explicitly stating no integration code in that task. T47 requires separate Nessie implementation and a real-agent smoke. Targeted Nessie source searches found no DeepCRM bridge. Thus “CRM already exists” is true; “Nessie already uses it” is not established.

## Verification evidence and limits

- `docs/done/phase-8-regression.md` records a previous disposable-database run at `e2996508de483676064695683c05d50684b930ce`, exercising 75/75 tools, resources, worker jobs and audit verification. This is historical evidence, not a fresh run at the inspected revision.
- `docs/done/first-deploy.md` records a previous host-local healthy service and installed Nessie app-key configuration, but public DNS/TLS was blocked at the time. No secret values were read. Do not assert that the public endpoint is currently live or broken from that old file.
- Fresh authenticated health, policy, UI-mediated invocation, change-feed and Nessie-agent tests belong in the implementation gate before relying on the service operationally.

## Decision for the Clients plan

Provide one customer UI with tenant-selectable authority: the product's built-in mode is backed by the existing DeepCRM service; external-CRM mode is backed by the selected external provider. Keep field ownership, external ID mapping, sync direction, conflict handling and outage state explicit. Clients owns communication handling; the selected CRM owns customer records; Nessie Task owns operational work. Link these records rather than rebuilding or bidirectionally duplicating their authority.
