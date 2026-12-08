# Document editing through agents

Run `pnpm exec turbo run test:document-agents --filter=@nessie/admin
--filter=@nessie/api --filter=@nessie/knowledge --filter=@nessie/runtime --concurrency=2` with a dedicated
migrated `DATABASE_URL` and `TZ=UTC`. The API gate exercises the actual MCP server/client transport,
original file-version writes and readback, ZIP upload and extraction receipts,
editable wireframe imports and edits, scope refusal,
version conflicts, and the existing upload/package routes. The admin gate
covers byte-preserving chunk assembly, Unicode, stale observations, read-only
and retired owners, and the existing live workbook tools. The runtime gate
checks range-bounded filesystem continuations, the actual S3 SDK over a local
HTTP server, GCS request bounds, EOF handling and attachment tenancy. Source
reads transfer each byte once across a complete continuation sequence.

`pnpm --filter @nessie/admin test:e2e:document-agents` runs the real standalone
Documents route and registered WebMCP tools at 1280 and 390 px. Set
`CHROMIUM_PATH` and an external `DOCUMENT_AGENTS_EVIDENCE_DIR`. It verifies a
source-file edit through the normal upload, cross-origin original filenames, actual preview refresh, stale save
refusal, recovery after a concurrent server edit, HTML preview/head preservation, the page tools held back while HTML typing is not yet saved, the person's text saved on top of a concurrent HTML save,
wireframe source edits and selected-team retirement. Authentication
and HTTP persistence are controlled; no live model or production write is claimed.
Run the existing `test:e2e:site-agent-editors` and workbook journey for their
shared owners. These headless browser journeys stay local and never run in CI.
See [the document contract](../../standards/document-agent-editing.md).

## HTML file workbench

The Preview, Code and Side by side views of an HTML file have three local
checks. None runs in CI.

- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs ui test/html-file-document.test.ts`
  prepares one document twice and checks that its linked files are fetched
  once, that a page edit is saved with its scripts, handlers and links put
  back, and that a closed viewer leaves no object URL.
- `pnpm --filter @nessie/admin test:e2e:knowledge-html-visual` drives the
  workbench over mocked downloads at 1280 and 390 px: the three views, phone
  width, **Edit text**, the interactive switch, saving after a rest, Ctrl+S,
  Undo, the seal when the file is closed, find, a read-only reader whose
  keystrokes save nothing, and the stacked phone layout. Set `CHROMIUM_PATH`. It uses a
  dev server already on `NESSIE_ADMIN_PORT`, or starts one.
- `pnpm --filter @nessie/admin test:e2e:knowledge-html` runs the same controls
  in the real Documents pane against an API and a migrated `DATABASE_URL`, and
  checks the stored bytes of each saved version: one version per sitting, an
  MCP save merged under typing on the page, and two colleagues in one file who
  see each other, see who is editing and keep both of their simultaneous changes.

The designer's chat beside an HTML file has these, the first two without a browser:

- `pnpm exec turbo run test:wireframe-packages --filter=@nessie/worker --filter=@nessie/knowledge --concurrency=1`
  covers the designer's HTML edits (one match per edit, edits applied in
  order, nothing saved when one misses, search in non-English text) and the
  shared source reader (UTF-8 only, a kept byte order mark, the size limit, a
  short read). The knowledge half needs `DATABASE_URL` for its package tests.
- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit test/html-session.test.ts test/html-merge.test.ts`
  covers which version an open file shows (another writer's is taken at once,
  never one the viewer has saved past) and how typing goes on top of it (both
  changes kept when apart, none merged when they meet).
- `test:e2e:knowledge-html` also asks the designer for a change when
  `NESSIE_MODEL_BASE_URL` names an OpenAI-compatible endpoint and
  `NESSIE_MODEL_NAME` its model. It sends one request from the chat, waits for
  the designer's version, checks that only the requested text changed, that
  the open page shows it without a reload, and that the designer showed in the
  presence strip and was named as editing. A local model can take
  minutes; `KNOWLEDGE_HTML_AGENT_TIMEOUT_MS` sets the wait.

## Local file upload command

Run `node --test scripts/nessie-doc-upload.test.mjs` through Builderella.
The checks invoke the command as a subprocess against a loopback HTTP fixture.
They cover multipart bytes and file types, ZIP keep and extract, retry receipts,
same-page Markdown, HTML, wireframe ZIP and YAML writes, stale versions, and
publication of the exact acknowledged version.
