# CRM MCP adversarial review — round 1

Reviewed source: `a7a752b53210534275fd052b6c9852f9fd37090a` on Windows Minis,
5 November 2026. This report is a source/interface audit, not a claim that the
live Full Send photo task passed. The coordinator owns that browser and its
native DeepCRM acceptance.

## Findings

1. **Public CRM record writes were missing.** `api/src/mcp/server.ts` exposed
   contacts and contact lists, outreach, templates and services, but no CRM
   object schema or native record create/update. `clients-contacts.ts` reads
   people; it cannot read a custom cafe/location object or save opening hours.
   Internal agents have the managed, dynamic `mcp_crm_*` projection. A separate
   DeepCRM connection was the only documented external doorway.

   This branch adds sixteen bounded `nessie_clients_crm_*` product adapters
   over the canonical catalogue, record, field, object, relationship and journal
   services. Values follow the live schema. There is no arbitrary native-tool
   forwarder, hard-coded hours model, new CRM store, provider picker, or invented
   agent identity. Each call requires its Clients scope and the live admitted
   selected team. Authority/schema/record revision checks and native approvals
   remain in the services.

2. **Internal outreach parity is incomplete.**
   `packages/runtime/src/builtin-clients-outreach-tools.ts` declares only
   `clients_batch_propose` and read-only `clients_template_list`.
   `worker/src/run/pa-tools/clients-batch-tool.ts` handles their proposal/list
   operations. There is no internal counterpart for saved template create/edit,
   archive/restore, variant save/translation/WhatsApp submission, or existing
   batch/report/settings reads and edits exposed by public MCP. The proposal
   chooses SMS/email only; public outreach supports WhatsApp. Human approval
   for sending is deliberate and must remain; missing preparation and read
   operations are a separate gap. This finding remains open for the next round.

3. **Record watches lack MCP parity.** The record eye control calls
   `api/src/services/comms/crm-records/watch.ts`; neither public CRM tools nor
   the internal tool catalogue exposes its targets/get/save operations.
   Internal `clients_tasks` already handles related follow-ups through the
   canonical identity-operation service, but public MCP has no corresponding
   record-linked task search/create/reschedule/complete/cancel adapter.
   These adjacent product operations remain open; native DeepCRM tools alone
   cannot replace Nessie's watch preferences and follow-up reminders.

## Authority review

The paired-agent standard explicitly says a device/OAuth credential names a
human and every call uses that human's application services. Existing public
Clients operations use that contract. The bounded adapters retain it; the
credential id is audit attribution and is never sent as a fabricated DeepCRM
agent id.

Upstream `deepcrm.live` source inspected locally:
`packages/mcp-inbound/src/nessie-context.ts` validates a human context with no
agent/run ids; `api/src/services/policy.ts` evaluates that principal against
the human's scoped rules. Agent contexts take a separate intersection with
`agent:<app>:<id>` rules. The adapters use the existing human-authorized product
service contract and do not expose DeepCRM's arbitrary tools, destructive
record APIs, or confirmation continuation endpoints. Native policy remains
authoritative. This is distinct from an internal Nessie agent's native-tool
call, which must retain its real agent/run provenance.

## Verification

`git diff --check` passed on Minis. The new `@nessie/api test:mcp-crm` Turbo
gate drives the actual MCP SDK and canonical record service over PostgreSQL,
with only the native record provider controlled. It covers typed hours
readback, missing write scope, another team, stale authority, nonwritable
fields and an unconsumed native approval. Execution on Maxis and API
typecheck/lint are pending at this checkpoint. No native app build or UI change
is part of these adapters. The real Full Send photo/CRM/UI result remains
unclaimed here.
