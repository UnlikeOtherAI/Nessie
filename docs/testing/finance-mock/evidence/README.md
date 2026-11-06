# Finance mock screenshots

These captures show fictional data in the real Nessie Finance components.
`index.json` maps every source screen and viewport to its labelled contact sheet.
Desktop sheets have two columns; phone sheets have four. Each sheet contains at
most eight states, read left to right, then down. D and P references in the PR
identify the 1280 × 900 and 390 × 900 captures.

The full 1,094-layout sweep ran on Maxis, Windows 11, in headless Chromium at
`48edb1803f4fb8adfbe11535abf76902b5806c9a`. A focused follow-up at
`5510b0c7d9c2b4acec1ae4358078be0618276f19` replaced the 22 captures affected by
read-only total semantics and empty chat inputs. Both runs passed the same 22
continuous desktop/phone journeys. Help-open and selected-upload states are
included after the authored inventory.

Navigation captures compare the actual base `63361d150fecf72d6d53a0eb2578f6ac3a567bfd`
with `5643a40ded`, using matching viewports, theme
and fixture inputs. They show only the changed desktop rail, phone browser bar
and native Clients menu. The final entry test clicked each doorway and reached
Finance Overview. The native case renders the actual admin components with the
installed-shell bridge contract; no native binary or live SSO was exercised.

After integrating parallel development, 12 layouts and all 22 continuous journeys
were rechecked at `5643a40ded`. These captures replace the import stepper,
transaction calendar, transaction activity table and seven-column agent-file
states. The renderer now retains all seven calendar columns and interprets the
prototype's step numbers as one-based.

The Opus screenshot review inspected all 69 desktop sheets and phone sheets
through `pk` before its provider run failed. Its stepper and calendar findings
were fixed and visually rechecked. The remaining phone sheets have automated
render coverage; a complete independent screenshot review is not claimed.

Raw PNG captures and machine-readable results remain outside the checkout under
`D:\BuildArtifacts\nessie\finance-mock-20261106`. Rebuild contact sheets with
`FINANCE_EVIDENCE_DIR` pointing there and `node admin/e2e/finance-mock/evidence.mjs`.
The `--body-only` switch reuses the committed images; `FINANCE_EVIDENCE_REF` is
the immutable commit containing them.
