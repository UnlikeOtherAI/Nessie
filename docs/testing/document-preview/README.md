# Documents readable preview evidence

The owning surface is the existing Documents file viewer. A saved file row or
version history opens it. Agent research is reached by asking an agent about an
attached or saved file in the existing conversation.

Before: product revision `820ad2af7974e343ad81ef404eda462667842225`, in its own
Maxis worktree. Only the common browser fixture was added to that checkout.
After: renderer and fixture revision `315c660953`. Both runs used the same light
appearance, Chrome, 1280 × 844 and 390 × 844 viewports. Phone captures are browser
viewports on Windows, not physical-device verification.

The headless `@nessie/admin test:e2e:document-preview` journey uses the actual
`FileNodeViewer`, controllers, Markdown renderer and pagination. HTTP responses
are synthetic around that UI. Native document parsing is separately exercised
with real Word, Apple iWork, OpenDocument, PDF and HWPX containers. The 22 Before
and 46 After PNGs cover ten document families plus loading, queued and partial
preparation, search, the final part, no matches, preparation failure and recovery,
empty, unsupported, oversized and request-failure states on both viewports.
The Documents row also verifies its size-limit title and accessibility label:
20 MB before, 128 MB after. The glyph looks the same in the captures; its
native hover/accessibility text is asserted by the browser journey.

Before Office/iWork previews only offered download. The new preparation, search,
section and failure states therefore have no same-state Before equivalent; the
matching file's download-only state is their baseline. PDF/media/text renderers
and existing file actions keep their owning surfaces.

The journey also checks that floating file actions cannot cover pagination,
retry is admitted once while polling, completed text stays visible during retry,
search excerpts supplied by the server are rendered, and empty states omit
irrelevant controls. The API gate separately checks exact versions and selected
team boundaries against Postgres.

The current journey opens raw Excel uploads in the workbook viewer. On both
viewports it checks the first worksheet and a data cell, switches to a sheet
literally named `first`, then changes the progress spreadsheet from Sales to
Operations. The old target must clear on the space change. A refused save must
leave the replacement selected, and a retry must open the Operations link.
The workbook fixture validates its space against the Documents response schema.

Run locally, headless, from a worktree with free configured API/admin ports:
`pnpm --filter @nessie/admin test:e2e:document-preview`.

Server verification uses Turbo `test:document-workflow` on worker/API/knowledge
and `test:document-extraction` on worker with `DATABASE_URL` exported for a
dedicated migrated database. The server gates passed 81 cases with zero skips; the admin cache-key and indexing-copy gate passed 17 more.
OCR and research inference use recording transports in those tests; real signed-in
production OCR and cloud research are not claimed by this evidence.
