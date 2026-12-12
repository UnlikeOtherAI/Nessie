# Sidebar name resize verification

The base product code is `672ab23f5f`; the before captures ran at `34bf366553`
with only the browser journey added. The after captures ran at `361a357b4f`.
Both use the actual admin components and the existing sidebar HTTP fixture,
with longer fixture names. They ran headlessly on Maxis, on isolated ports
5484/5485, without an API or database.

The sequence for each screen is wide, narrow, then restored. Tree columns
use pointer dragging: Documents 448 → 240 → 448 px; Projects 448 → 200 →
448 px. Finder list/column views use viewport resizing: desktop 1280 → 900
→ 1280 px and phone 390 → 320 → 390 px. Every viewport is 900 px high.

Before: Documents spaces, nested folders/documents and project document names
stayed shortened after widening. After: all 12 cases restored every measured
label's original text and width through two cycles. Channels (including group
messages), Projects, Clients, Admin and Your settings also passed. The JSON
reports retain their measurements; screenshots cover all seven affected
screen/device combinations at each step before and after.

The changed component passed focused ESLint on Maxis. Translation lint passed
for all seven locales; no user-facing wording changed. Native source and build
inputs did not change, so no native build or installation was performed.
