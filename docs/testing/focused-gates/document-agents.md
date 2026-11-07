# Document editing through agents

Run `pnpm exec turbo run test:document-agents --filter=@nessie/admin
--filter=@nessie/api --filter=@nessie/knowledge --concurrency=2` with a dedicated
migrated `DATABASE_URL` and `TZ=UTC`. The API gate exercises the actual MCP server/client transport,
original file-version writes and readback, wireframe edits, scope refusal,
version conflicts, and the existing upload/package routes. The admin gate
covers byte-preserving chunk assembly, Unicode, stale observations, read-only
and retired owners, and the existing live workbook tools.

`pnpm --filter @nessie/admin test:e2e:document-agents` runs the real standalone
Documents route and registered WebMCP tools at 1280 and 390 px. Set
`CHROMIUM_PATH` and an external `DOCUMENT_AGENTS_EVIDENCE_DIR`. It verifies a
source-file edit through the normal upload, cross-origin original filenames, actual preview refresh, stale save
refusal, recovery after a concurrent server edit, HTML preview/head preservation, pending HTML draft protection,
wireframe source edits and selected-team retirement. Authentication
and HTTP persistence are controlled; no live model or production write is claimed.
Run the existing `test:e2e:site-agent-editors` and workbook journey for their
shared owners. These headless browser journeys stay local and never run in CI.
See [the document contract](../../standards/document-agent-editing.md).
