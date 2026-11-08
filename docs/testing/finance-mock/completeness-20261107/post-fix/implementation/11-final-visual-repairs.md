# Final screenshot and recovery repairs

The bounded Opus screenshot review inspected all 96 PNGs in the two accepted
before/after tranches, from a first-time user's perspective. Its read-only
worktree was `t3-5e917ff6` at `4ef9bf676abea7fecf5aeb02879a4e616661da90`.
No source changes or new accountant audit were delegated. The review rejected
the previous visual acceptance despite the automated flow pass.

| Finding | Disposition |
| --- | --- |
| P1 saved cash lost duplicate-account label | Detail, list and transfer readback now use the same account label as the selector, including its ordinal number. The retained financial ID remains unchanged. |
| P1 desktop credit export clipped amount columns | Receipt identity is kept together in one wrapping cell, beside Net, Tax, Total and Currency. The focused browser journey now measures the final column and table against their viewport. |
| P2 vague archive review/result | Review names every affected schedule. Archive retains only the changed schedule IDs; result reads their current canonical account references. Review, result and restore copy are translated in all seven locales. |
| P2 internal document sign and inconsistent minus | The preview removes the sign column and uses a minus on the actual credit amounts. Typed downloaded values and `documentSign` are retained. |
| P2 raw export field names, IDs and implementation prose | Handoff preview uses translated record types and human document references. Receipt preview removes duplicate ID/revision summaries. Period has a label, file size uses the shared formatter, omitted records keep captured readable labels, and help describes the receipt-file action. |
| P3 empty phone preview labels | Handoff uses record type and one complete record description; empty Source/Reference cells are gone. |
| P3 redundant ready line | An open preview only shows a download notice after a request or refusal. |
| Other P3 wording preferences | Zero-fee guidance remains a truthful statement of the selected fee. The existing transaction-cancellation wording and tax-review state were not changed; neither was a reproduced functional defect. |

The family replay also reproduced a real edit bug: entering receipt evidence and
returning reinitialized `transaction_edit`, losing its unsaved note and amount.
The owning identity transition now treats the evidence screens as editor detours.
A regression checks draft retention, unchanged committed cash, explicit Cancel,
and a subsequent clean editor.

The first broad replay is preserved at
`D:/BuildArtifacts/nessie/finance-completeness-20261107/final-acceptance-replay-20261108`.
Receipt decisions, intake/upload, accounts, statements and suppliers passed.
Other failures include the reproduced edit bug and harness issues: missing
external output paths, an obsolete `agent_send_done` expectation (the supported
receipt is `agent_sent`), a deliberately cancelled credit draft expected to retain
old text, a Records locator matching a background list, and fixture-reset
navigation while a native before-unload prompt remained pending. The wrappers
now supply external defaults, the flows use their current controls and source
decisions, and only explicit fixture resets accept before-unload prompts.

Focused Turbo verification passes 388 tests with no failures or skips; these are
browser-local checks with no database coverage claimed. Strict Finance types,
scoped lint and all seven translation catalogs pass. Updated browser and image
acceptance are pending. No final PR or combined completion is claimed.

## Current accepted checkpoint

All 16 families now have accepted desktop/phone receipts. The [current integrated
acceptance](12-integration-acceptance.md) records exact revisions, flows, counts,
superseded failures and scope limits. Earlier pending statements in this report
describe its historical checkpoint. Final PR/CI delivery is tracked separately.
