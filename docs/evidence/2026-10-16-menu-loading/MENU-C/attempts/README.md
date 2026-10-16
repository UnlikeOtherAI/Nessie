# Failed and incomplete attempts

These artifacts are diagnostic history, excluded from the accepted screenshot
inventory in `verification.json`. Logs have credential-shaped strings redacted;
they contain synthetic fixtures and local paths, not production traffic.

- The earlier loading journey used the wrong desktop empty-state locator.
  The final loading journey passed at both widths; no rows were fabricated.
- The earlier reader used obsolete editor-return selectors and had a cold
  navigation timeout. The adopted `f2ce5f12d` run recorded only the phone pass;
  its desktop outcome was absent, so it was not accepted as a complete run.
- At `ff668dc16`, the reader passed all phone checks, then the added desktop
  final-reference check matched both report text and the Sources sidebar.
  `4da117712` scopes that check to the report body; scroll and actual trial-click
  requirements remain. The desktop rerun passed.
- Admin typecheck at `ff668dc16` rejected a Skills fixture passing a nested
  version into the stronger history contract. `4da117712` supplies its explicit
  history receipt; the DTO contract remains strict and the rerun passed.
- Broad ESLint at `4da117712` found three Documents fixture line-length errors
  and three inherited Channels errors. `fb28a4e04` wraps the Documents lines;
  all 46 Documents-owned changed code files passed. The integration owner was
  given the inherited Channels locations for its own final lint.
- Project Docs at `96656e381` timed out on its initial 30-second cold navigation,
  before an application assertion. The next run at `9c0a30e90` used a bounded
  120-second deadline, reached the editor, then exposed the fixture's absent
  creation-recovery path's missing prerequisites. The editor retained the title
  and showed an error; no creation POST occurred. `4152b2527` implements the
  absent receipt-not-found, keyed create and receipt retrieval contract, but
  that transport was not reached: the fixture had not admitted a content scope.
  Its typecheck also caught the optional first path segment; `446e5a3e2` narrows
  the route before extracting the key and passed typecheck. The next browser
  attempt still failed before a create because admission was absent.
  `e3d8c85b6` uses the established synthetic admission before mount, records the
  reads and asserts admission plus exactly two receipt GETs and one create.
  The complete journey then passed all three views and both widths, including
  read-only and retry. No production admission or recovery rule was relaxed.
- The earlier API pending-repair fixture had a count-one marker alongside two
  canonical documents, which is not a valid pending cutover. It was changed to
  the supported count-zero/no-document pending state. The integrity rules were
  retained; final API coverage passed 39 tests, including pending recovery.

Old failure PNGs are retained here under diagnostic names. They do not establish
current behavior or a successful feature check. The parent manifest records the
final successful sources and any remaining verification separately.

## Scoped footer false-zero finding

Independent review of `e3d8c85b6` found a production defect in the Project Docs
error frame: the error/Retry body was accompanied by a misleading `0 items`
footer. Its original frame is preserved only here as
`project-docs-e3d8c85b6-false-zero-footer-1280.png`.

Before the project ensure resolved, the active column key was still `root`.
`DocumentsFinder` chose its disabled organisation root query as the footer read,
even though this was project scope. `90122e148` requires organisation scope for
that choice and otherwise follows the real scoped pages read. `8b685bd7e` also
routes unresolved initial scoped reads through the existing loading/error
component, so phones with no footer show loading instead of a blank body.
An existing selected space remains visible during background fetching. The
final targeted harness at `299bd47da` checks held ensure, successful empty,
error and retry at both widths; the parent manifest records its result.

The earlier interim typecheck exited zero, but production changed during the
status correction. It is not counted as a final-source typecheck. The combined
branch must verify its exact final tree before the main PR.
