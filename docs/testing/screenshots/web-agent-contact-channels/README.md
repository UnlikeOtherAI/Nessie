# Homepage agent contact copy

The existing agent introduction and email card group email, phone numbers and
WhatsApp. The same two copy changes are translated in all 41 website languages;
`web/public/llms.txt` carries the same description.

Headless Chromium on macOS exercised the homepage at `http://127.0.0.1:5519`:
British English at 1280 and 390 px, plus German, Arabic and Japanese at 390 px.
The introduction and first card matched their catalogs, all six existing cards
remained present, and the changed text had no horizontal overflow or page errors.
External API responses used an anonymous visitor fixture. No live phone or
WhatsApp conversation was tested; this change alters website copy only.

The Before images use base revision `186671bb4a`; After uses `fadb0d697f`.
Matching images show the same homepage section, dark theme, viewport and scroll
position. Local checks used the existing JavaScript tools with worktree-local
package aliases and cache; no production or native bundle was built locally.
