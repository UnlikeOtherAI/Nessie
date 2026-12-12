# Integrated validation before deployment

This checkpoint records source and controlled-provider checks. The live Full
Send photo save remains a separate acceptance check; this document does not
claim that a production business or its hours have been saved.

## Source and database gates

Windows Minis ran the focused Turbo gates against the dedicated migrated
`nessie_photo_crm_20261105` PostgreSQL database, with concurrency two and
compiler heaps bounded to 5 GiB. Maxis was serving the existing inference
route and had limited memory and disk headroom during the review runs, so
these checks used the permitted local fallback.

- Schema management: 2 passed.
- Worker management and exact-source admission: 68 passed.
- Public CRM MCP SDK: 10 passed.
- API management, create recovery and native confirmations: 44 passed.
- Local-inference/source lifecycle: 73 passed in the earlier integrated run.

Each gate reported zero failures and zero skipped tests. Some API cases occur
in more than one focused command; these counts are not a unique-test total.
The final API gate passed on `6cafe0dbb02ffbea99252c8c84f87fb3ae251bc8`.
Schema, worker and SDK gates passed on `dc3ab4b04449cff81d9152938bd171d84d9a08e3`;
later source changes affected API roster transport, test fixtures and three
concise tool summaries. The summary correction preserves their meaning and
the complete tool descriptions; CI had caught the 80-character catalog limit.
The source/lifecycle gate passed on `23527633075a18dc95a98c59f2a4252b73115f6e`,
and its exercised implementation has not changed since that run. Worker
compilation passed in the final management run.

The SDK tests use the real MCP SDK and PostgreSQL with controlled native
provider responses. They establish protocol, authority and recovery behavior,
not a live Full Send HTTP pairing or production DeepCRM write.

## Browser and review evidence

Both requested adversarial reviews completed six rounds. Their final reports
are [MCP round six](mcp-review-round-6.md) and [UI review](ui-review.md).
The UI reviewer used the real routed components in local headless Chromium,
with intercepted backend/provider responses. Existing company Hours rendering
also passed without installing the optional advanced CRM profile.

The [final manifest](final/manifest.json) contains 22 matching desktop/phone
comparison rows and 40 PNGs, whose SHA-256 values were rechecked during
integration. Four new failure states explicitly have no prior equivalent.
The actual Before revision is `a7a752b53210534275fd052b6c9852f9fd37090a`.
No unchanged navigation pages were added to the screenshot set.

Scoped ESLint, all seven translation catalogs, Markdown structure and the
changed-code line cap passed. Git diff whitespace checks passed. GitHub CI
also passed lint, typecheck, build, upgrade and both smoke gates on source
`6cafe0dbb02ffbea99252c8c84f87fb3ae251bc8`; remaining CI outcomes and the live
post-deployment result belong in the final pull request and delivery report.

The final live check must attach the original photograph without transcribing
its hours into the prompt, use the selected Qwen route on Maxis, save a clearly
labelled test business, read the native record back through MCP and inspect the
persisted weekly schedule and timezone after reloading its Clients UI page.

## CI catalog inventory corrections

Full CI identified two stale test inventories after this checkpoint: the
live-requester list omitted the eight management tools, and the MCP naming
check did not recognize three read-only operation names. Their production
requester checks and read/write annotations were already correct. The explicit
expected names now include those operations without relaxing either assertion.

The worker management gate now includes the existing project-operator admission
suite; its expanded rerun passed 84 cases. API management now includes the
existing MCP OAuth/annotation rules; its expanded rerun passed 53 cases. Both
reported zero skipped tests. The existing runtime summary gate passed all five
cases. These reruns exercised the working-tree corrections committed with this
report, with the same dedicated PostgreSQL database and bounded Turbo settings.
Scoped ESLint and Git whitespace checks passed for the corrections. They change
test expectations and focused commands, not production authority or UI behavior.
