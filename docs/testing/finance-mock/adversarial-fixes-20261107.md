# Finance adversarial fixes

The Sol xhigh and Opus 5.5 xhigh audits found overlapping navigation defects
and additional usability gaps. The follow-up corrects the confirmed defects:

- Menus preserve the authored Studio, Retail and view-only destinations,
  including returning to the phone root and resetting mock data. Changing the
  real selected team retires all mock state.
- Header extraction applies visibility and bindings recursively. The shared
  screen bar executes the applicable authored Back destination, including
  nested receipt alternatives. Back from completed invoices and payments
  cannot reopen their confirmation steps.
- Save creates a local form checkpoint. Discard restores it; Clear removes
  the scoped filter edits without erasing unrelated saved fields.
- All 402 incomplete phone handoffs now carry the desktop counterpart's actor
  and task. Direct CFO requests explicitly select the CFO. Sent text appears
  verbatim in the mock conversation, including multilingual text.
- Phone titles wrap, prefilled message bodies use a textarea, and mock controls
  occupy less vertical space. Ordinary phone navigation reuses Nessie's menu;
  the authored menu screens remain reachable through the review catalog.
  The added duplicate Help close button is removed.
- Alerts preserve warning, error, success and information semantics through
  the shared Notice. Badges, loading blocks and checkboxes use shared primitives.
- Upload copy distinguishes local filenames from the fictional sample outcome.
  The explanatory notice and contextual navigation are translated in all seven
  locales. Imported financial copy remains English under the approved exception.
- Finance no longer emits an unverified usage category. Its eventual collector
  contract remains a production task, documented in the product-usage guide.

The mock deliberately remains available to every signed-in team under the
approved greenfield scope. The phone bar uses its existing More behavior; no
second navigation framework or production access gate is added. Authored
wallet/receipt icons remain the source's icons. Financial outcomes, filter
results and agent replies remain fictional prescribed scenarios, with no
financial backend, provider, persistence or authority changes.

## Verification

On Maxis / Windows, headless Chrome exercised product revision
`745ce145c9653b153b2b3f8c5ce6f5e56970e24d`, using isolated ports 6490/6491.
Both adversarial replays pass all 27 expectations. Independent source comparison
covers 1,094 layouts and 24,992 nodes with zero compilation or image mismatches.
Strict wireframe validation reports no errors or warnings.

Complete before/after sweeps cover all 1,094 layouts at 1280/390 pixels and all
22 continuous user journeys. Another 18 before/after captures cover representative
768/1024-pixel and Midnight-theme states. No runtime errors, mock backend calls,
broken source images or horizontal page overflow were observed. The admin unit
suite, typecheck and focused source, translation, navigation and lint checks pass.

Screenshots and revision provenance are recorded in
[the evidence index](adversarial-evidence/README.md). Raw captures and replay
results are preserved outside the worktree under
`D:\BuildArtifacts\nessie\finance-adversarial-fixes-20261107`.

Shell authentication is stubbed. No live SSO, native installation, Site Agent
execution, financial integration or database coverage is claimed. The original
failing reports remain in the [Sol audit](adversarial-sol-20261107.md) and
[Opus audit](adversarial-review-2026-11-07.md); their results describe the reviewed
base, not the corrected implementation.

The production-image gate exposed an eager Finance import that exceeded the
initial bundle budget. Revision `e2496e88ccf0a55fe9f3ebea3c23143569f24906` loads
the menu on entry to Finance, preserving its scenario state. The lint-gated
production build now passes: initial raw JavaScript is 4,519,857 bytes against
the unchanged 4,800,000-byte limit. Both 27-expectation replays and all three
real-entry fixture flows pass after this change. The entry replay also holds
and releases the menu request to inspect its shared loading skeleton.
