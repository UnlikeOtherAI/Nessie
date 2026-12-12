# Docs browsing verification

Verified on Windows 11 Maxis with headless Chromium at 1280 × 900 and 390 × 900
(touch). Before source is `1400c97ca0a6d487354e6ee78d4500e5057a40ec`.
After application source is `7f5280da79ad9add0cb9a6e91c29b764477e8255`.

The actual admin/router/components run with deterministic HTTP/live fixtures.
Before captures ran from the actual detached base checkout; After captures ran
from the implementation branch, using the same pinned dependency versions and
HTTP/live fixtures. Reduced motion was enabled for stable captures. Both use the
same theme, viewport, documents and selection.

Changed states: desktop Docs tree (resize pill, filename and Agents header),
desktop/phone document list and columns (long filename), and desktop/phone
wireframe browsing in both Documents and Project Docs (package suffix and
page-only menu). Phones have no tree divider. Screenshots cover only these
changed states.

`before-results.json` and `after-results.json` record the completed browser
journeys: hover, drag, width persistence after reload, keyboard bounds,
category-header parity and collapse/expand, extension visibility, page selection
and reload. The wireframe menu exposes exactly the two page names, with no
components or configuration entries.

`upload-results.json` records the ordinary New → Upload flow on desktop and
phone. HTTP persistence is a fixture, while multipart ZIP extraction and export
use the real API archive functions. A malformed ZIP is rejected without a new
package. A valid archive becomes an editable package, opens its rendered Home
page, and downloads as `Imported.wf.zip`. Comparing the entire imported/exported
file map proves that the reusable component module and all other package files
survive. This does not claim a deployed API/database or real-provider agent run.

The focused admin Turbo wireframe gate passed 90 unit tests with zero skips.
Admin type checking, ESLint over the changed code, Markdown structure and all
seven translation catalogs passed.
No native application source, dependency or build input changed; native apps
were not built or installed.
