# Photo input and CRM readback

Local vision uses the executor `test:local-openai` and worker
`test:local-inference-lifecycle` Turbo gates, with `DATABASE_URL` exported.
The worker gate includes database-backed owner-file lineage, third-author and
legacy-source refusals, and fixed source-permission notice recovery.
The [endpoint contract](../../plans/2026-10-09-executor-openai-endpoints.md#images)
describes setup and the separate live photo check. A direct model response does
not establish a successful product save.

Read-only CRM opening hours use the local headless
`node admin/e2e/crm-records/hours-readback.mjs` journey. It covers the existing
Locations doorway and typed readback at desktop and phone widths; see
[CRM record checks](../clients-crm-records.md). Fixtures do not establish live
Full Send or native DeepCRM acceptance.

Context admission and completed-tool recovery: `turbo run test:context-recovery
--filter=@nessie/worker --concurrency=2` with an exclusive migrated `DATABASE_URL`;
see [context continuation integrity](../working-context-continuations.md#context-admission-recovery).

Internal/public Clients management and exact own-source CRM write admission use
`test:clients-management` on schemas, worker and API through Turbo, with a
migrated `DATABASE_URL`. This includes held-tool routing, SDK discovery/readback,
authority/scope refusals and one-use disclosure proofs; see
[photo and MCP acceptance](../clients-mcp-photo.md#exact-own-source-crm-admission).
These gates include public revision references through secret filtering and
canonical writes; changed references still fail, and user content remains filtered.
The worker gate also runs the complete live-requester tool inventory and its
unattended/agent-arm refusals. Include runtime `test:source-provenance` when
changing catalog summaries; it enforces the shared concise-summary contract.
The API gate includes the public tool read/write annotations and title
inventory, including proposal-only profile review and follow-up discovery.
