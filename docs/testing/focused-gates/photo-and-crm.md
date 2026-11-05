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
