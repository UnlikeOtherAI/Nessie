# Navigation journeys

Dashboard captures use the actual project overview tile and dashboard page with deterministic fixture transport. Before source is the PR base `c004348f7c26cf22320839e6be87bbb18ed1874b`; After source is `0971734479` (the integrated redirect repair plus single-layout rectangle consumption). The same `admin/e2e/dashboard-designer/navigation.mjs` runner captures both revisions.

Journey order: project overview → dashboard opened → Back to overview → dashboard reopened and reloaded → phone resized to desktop and reloaded. Both 1280×900 and 390×900 (touch) use Nebula, en-GB and reduced motion. The final rotated frame is 1280×900 within the phone-origin context.

Assertions cover the actual tile doorway, return destination, one added history entry, consumed transition state, reload, resize and no uncaught browser errors. Before retains a spent rectangle on phone reload; After removes it without adding a Back stop. The accounts/SSO backend is synthetic; these captures do not establish authenticated production behavior.

The paired JSON files record each completed assertion group. Reproduce with `NAV_CONSISTENCY_EVIDENCE_DIR` set to an absolute path outside the checkout and `NAV_CONSISTENCY_PHASE=before|after`.

Dashboard visual comparison: six of nine pairs are byte-identical. Remaining pairs differ by 4, 55 and 44 pixels respectively, confined to glyph or rounded-card edge antialiasing; inspected frames show unchanged layout, content and controls. `dashboard/dashboard-comparison.json` records hashes, pixel counts and bounds. The navigation behavior changes are established by assertions, not by visible layout differences.
