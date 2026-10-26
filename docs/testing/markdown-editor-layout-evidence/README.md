# Markdown editor layout evidence

The same focused browser journey ran against the base product files from
`483a1cd044577d389ae346e5b4d22aa60f5e7cab` and the final implementation at
`89f5fb75da` on Windows Maxis using headless Chrome. Each capture uses the same
light theme and a 900 px viewport height, with widths of 1280 px and 390 px.
The fixtures contain synthetic text only.

Run: `pnpm --filter @nessie/admin test:e2e:knowledge-markdown-layout`.
The journey runs the real navigation, document view, editor and autosave UI
with controlled API responses. It verifies layout, overflow, save and reload,
retry and conflict handling; it does not establish real API/storage delivery.
The existing real-stack Markdown file journey owns that coverage.

## Screen coverage

| Order | Screen/state | Desktop | Phone |
| --- | --- | --- | --- |
| 01-document | Before and after | 1280 × 900 | 390 × 900 |
| 02-loading | Before and after | 1280 × 900 | 390 × 900 |
| 03-editor | Before and after | 1280 × 900 | 390 × 900 |
| 04-load-error | Before and after | 1280 × 900 | 390 × 900 |
| 05-too-large | Before and after | 1280 × 900 | 390 × 900 |
| 06-saving | Before and after | 1280 × 900 | 390 × 900 |
| 07-saved | Before and after | 1280 × 900 | 390 × 900 |
| 08-document-saved | Before and after | 1280 × 900 | 390 × 900 |
| 09-save-error | Before and after | 1280 × 900 | 390 × 900 |
| 10-conflict | Before and after | 1280 × 900 | 390 × 900 |

Both measured final dialogs retain 16 px outer margins. The text field is
694 px tall on desktop and 686 px tall on phone, while the Done button remains
within the dialog. Exact measurements are retained beside the images.
