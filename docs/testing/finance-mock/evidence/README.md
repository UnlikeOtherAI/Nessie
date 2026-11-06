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

Navigation captures compare the actual base `1400c97ca0a6d487354e6ee78d4500e5057a40ec`
with `c8b5f082cc88d46314ce55ea0b74ed24c506d2fe`, using matching viewports, theme
and fixture inputs. They show only the changed desktop rail, phone browser bar
and native Clients menu. The final entry test clicked each doorway and reached
Finance Overview. The native case renders the actual admin components with the
installed-shell bridge contract; no native binary or live SSO was exercised.

Raw PNG captures and machine-readable results remain outside the checkout under
`D:\BuildArtifacts\nessie\finance-mock-20261106`. Rebuild contact sheets with
`FINANCE_EVIDENCE_DIR` pointing there and `node admin/e2e/finance-mock/evidence.mjs`.
The `--body-only` switch reuses the committed images; `FINANCE_EVIDENCE_REF` is
the immutable commit containing them.
