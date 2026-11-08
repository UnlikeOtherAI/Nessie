# Finance chrome implementation

This branch owns Finance menu presentation, header entity/action marks,
remaining customer-facing implementation copy and C08-006's language doorway.
It does not change financial record semantics, providers, APIs, identity,
general fields/tables, compact-task dialogs or the global assistant framework.

## Checkout and authority

- Prepared and only writable checkout:
  `C:\Users\ondre\.t3\worktrees\Nessie\t3-9e0a0199`.
- Branch: `t3/finance-navigation-chrome-copy`.
- Confirmed clean initial HEAD and coordinator base:
  `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`.
- Host: Maxis, Windows, Node 24.19.0, pnpm 10.22.0, installed Chrome headless.
  Initialized executor and installed this worktree's own frozen admin dependency
  closure. No borrowed dependencies/dist, other checkout edits, subdelegation,
  PR, merge, watch, native build, database or ChatterBox use.
- Read project/UI design/Unslop instructions, navigation/overlay/native-shell
  contracts, testing/Finance guides, implementation and delivery briefs,
  integrated domain reports and the relevant original/layout/code findings.
  The twenty completed audits were inputs, not repeated assignments.

## Interfaces and integration

`financeMenuModel(screen, menuScreen, label, clientsLabel, frame)` returns the
existing typed `SidebarMenuModel`. Authored destination maps remain unchanged.
Studio exposes nine destinations, Retail's authored pane eight plus its Back,
Retail's ordinary sidebar/phone root nine including Overview, and read-only two
distinct destinations. Restricted desktop access retains only Clients; the
phone keeps its existing Choose another team recovery.
`FinanceMenu` draws that model through `SidebarMenu` in the sidebar or page pane.
It creates no navigation, permission or persistent state authority.

`financePageIcon(screen, authoredIcon?)` combines the shared menu marks with
explicit entity metadata and the authored receipt marker. `financeHeaderAction`
assigns typed action icons/translation keys by structural node identity. New
actions use plus, intake uses upload, originals use eye/download and
reconciliation uses checklist. Unknown navigation actions use arrow-right.
An owning projection can supply the typed `MockNode.headerAction` metadata
when it promotes an action into the shared header: create/upload/open/download,
edit/save/archive/delete/retry. Structural translation keys also identify
existing original-file controls. Neither behavior reads translated label text.
Generic source-header Ask agent duplicates are omitted; financial workflow
actions and the shared Help/global assistant remain owned by their existing
components. Oak & Co uses the existing IdentityTile and its already-held name.

`LanguageSelect` is extracted from `UserMenuPopover` without changing its
choices or account-menu behavior. `FinanceLanguageSettings` stages only an
editor value; Save calls the existing `LocalizationProvider.setLanguage`.
Cancel, Back and team retirement discard that editor value. This adds no
language store or SSO mutation path. Shared preference failure retains the
provider's existing rollback behavior. Financial prose is still authored
English; this page no longer promises to reformat every imported amount.
The typed edit uses the existing scoped `useDraft` primitive, without a server
lane. Its handle lets the owning shared header discard before Back; Cancel,
Save, team retirement and shared-authority changes clear the same draft. It
never supplies the account's chosen language or grants authority.

Business changes are limited to `defaultInvoiceSettings()` seed copy:
`GB 123 4567 89` and `Main account`, matching the existing presentation facts.
User-entered financial text is preserved rather than censored. The copy adapter
uses exact authored strings/IDs, including Retail recovery wording and removal
of the rollout page's review-only alert/access-preview controls. Generated
inventory, scenario maps, financial names/IDs, byte sources and reducers remain.

`financeAuthoredScreen` now adapts immutable inventory inputs before record
projection, through `financeInventory`. `financePresentation` extracts chrome
without rewriting projected values, and the shared title reads the projected
heading unchanged. This boundary prevents even an exact template phrase in a
saved issuer/payment instruction from being replaced. Consumers starting from
raw compiled screens must prepare those authored inputs before projecting
records; never run copy substitutions over committed customer text.

Shared integration hunks to preserve:

1. `FinanceMockScreen.tsx`: imports; filter generic header assistant controls;
   translated/typed header actions; language title; entity leading mark;
   hide a menu's self-doorway; render FinanceMenu/language body at their exact
   routes; discard the language draft before its existing Back command.
   Existing field handlers, reducers, byte callbacks, team fences, footer
   geometry, other Back commands and shared Help remain intact.
2. `FinanceSidebarContent.tsx`: delegate drawing to FinanceMenu with the same
   selected screen and session menu context.
3. `UserMenuPopover.tsx`: replace its literal select with shared LanguageSelect.
4. `business-model.ts`: the two seed values only.
5. All seven `finance.json` catalogs: menu labels, language title/help and nine
   header-action labels.
6. Local fixtures: real LocalizationProvider around the isolated Finance fixture;
   an opt-in preference-refusal response in the ordinary entry fixture.
7. Finance verification guide and focused-gates signposts. No root delivery
   ledger, historical audit probe or another worker's domain was rewritten.
8. `mock-types.ts`: one optional typed `headerAction` field for owning projections.
9. `finance-inventory.ts`: preserve template-help/mobile-context composition,
   then prepare immutable authored copy before any record projection.

## Findings and evidence

| Prior ID | Disposition within this scope |
| --- | --- |
| L01-001 | Repaired the remaining Retail recovery sentence, availability title/reviewer alert and two access-preview shortcuts. Repaired the foundation's two invoice-setting seed values. Existing original-image/download copy cleanup is inherited, preserved and inspected; it is not a new repair here. |
| L01-003 | Repaired: all three authored menus reuse the flat scoped SidebarMenu model; icons, labels, every destination and Back were exercised at both widths. No grouped Finance heading, catalog, reset or self-menu doorway. |
| L01-007 | Repaired the remaining Retail/customer/team/privacy header marks, including Oak & Co's IdentityTile. Existing owning-section marks remain. |
| L05-006 | Repaired remaining intake/upload marks; retained the foundation's document marks on receipt processing/review. |
| L07-009 | Repaired the four evidence-download document marks and made the authored receipt marker independent of a route-name prefix. Existing linked/source document marks remain. |
| L17-007 | Repaired supplier bill/source and payment-task marks. Supplier directory/record organisation marks are preserved. The retained paid-bill address resolves to canonical supplier_bill, rather than inventing another result page. |
| C08-006 | Repaired the disconnected selector through the existing shared language authority. All seven actual i18n/navigation choices, Save/readback, Cancel, Back, retained navigation, retirement and preference refusal were exercised. Imported financial prose/number formatting is not newly promised to follow that choice. |
| L20-006 | Partial, not closed: existing CFO/PA header IdentityTiles are preserved and readonly_agent uses the same tile. Picker-row identities and C20-009 actor continuity are outside this branch. |

Header-action semantics also replace the universal plus with upload, checklist,
eye/download or explicit typed intent; creation retains plus. The nine current
projected header controls have explicit structural metadata. Generic source
Ask agent duplicates are omitted while the existing shared assistant remains.
No earlier finding ID is invented for this cross-family correction.

The copy scan found **zero remaining banned implementation announcements** in
its finite authored/initial-record scope: 1,094 layouts, 1,094 responsive
projections, 80,579 inspected strings and seven distinct SVG assets. Eight
financial proposal strings were deliberately preserved. Arbitrary user text is
not filtered: the browser saved `Sample file` as issuer and
`SAMPLE ACCOUNT — not payable` as payment information, then read both unchanged
in the invoice document. These entered values are regression evidence, not
remaining seed-copy defects. No actual payment credential or payment service
was added.

The following header families were already repaired at the integration base
and are preserved rather than newly claimed: L02-009, L03-005, L04-001/005,
L06-001/007, L10-009, L13-008, L14-004, L16-006 and L18-009. L01-002/004/005/006/008
and the other families' shared fields/tables/dialogs remain with their owners.

## Revision, checks and observed flows

Evidence root (outside Git):
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\finance-chrome`.

- Actual base: `before-final/results.json`, source
  `f1aaa86f7885b083d7985d2f318b73110f2dbf4f`, tree
  `df3ae2b01e7d52cd4e78931ad8cc291e26bfbbb1`. The fixture loads the actual pinned
  Finance modules and sidebar/account-menu modules with Git object reads;
  no checkout was switched or rewritten. This run has 204 page captures and
  two canonical-address receipts, with zero runtime/console/Finance API errors.
- Final: `after-accepted/results.json`, source and ending revision
  `5bd47485daf288e8aa838acec93b99f0c6670435`, tree
  `0f92da5cf7469d333ef106890f9c94df834119d1`. Both working-tree receipts are
  empty. A later report-only commit does not change the exercised product.
- Both runs: Maxis, Windows, Node v24.19.0, Chrome 156.0.8078.80, headless,
  Nessie theme, initial en-GB, 1280×900 and 390×900. Own Vite source aliases and
  dependency closure; no API process or database. The server health check
  returned 200 with `@vite/client`. Port 6673 was checked before use and is free
  after the owned fixture stopped.
- Compiler/browser/asset rendering held `Local\NessieFinanceVerification`,
  acquired in 30-second intervals and released in finally. The final launch
  load check reported 13% CPU and about 17 GiB free RAM. No other fixture was
  stopped.

The complete final replay passed **306 receipts**: 204 page captures, 16 language
state captures and 86 interaction receipts. `flows-recovery/results.json` is
the earlier focused 102-receipt pass on the same source/tree. Final error arrays
are all empty: no page errors, console errors or Finance API requests.

Observed at both widths:

- Ordinary main-navigation Finance entry, every Studio destination and Back;
  desktop in-context Retail/read-only sidebars and phone contextual Finance
  doorways, all nine/two destinations and Back; authored Studio/Retail/read-only
  panes, all nine/eight/two links and Back with the original scenario map.
- Existing access-loss recovery: desktop Clients return, phone permitted-team
  doorway. Member and owner without superuser are denied before Finance mounts.
- Add receipts header action and Back; shared pagination next/previous with the
  footer inside the viewport. One shared Assistant doorway opens its actual
  connection-recovery rail, closes and reopens; no Finance-specific chat added.
- Invoice-detail Save and document readback retain exact customer-entered prose.
  Language editing is reached from Reporting preferences, stages without
  changing i18n, cancels through Cancel and Back, saves/reopens every supported
  locale, and reads matching HTML language, shared storage and all nine
  translated menu labels. Retained phone/split navigation discards canceled
  edits. Team retirement clears the edit. The existing preference-refusal path
  rolls back to English and ordinary reopen reads English.

`checks.json` and adjacent logs record focused checks on the exercised source:

| Check | Result and boundary |
| --- | --- |
| `DATABASE_URL=dummy pnpm exec turbo run test:finance-session --filter=@nessie/admin` | 135 pass, zero failed/skipped. Dummy URL points to unused localhost port 1; **no database coverage**. |
| `pnpm lint:translations` | All seven catalogs pass. |
| `pnpm lint:navigation-surfaces` | 204 paths, 148 surface rows and seven checks pass. |
| `node admin/scripts/finance-mock-source.mjs --check` | 547 desktop/547 phone layouts, all routes resolved; generated files unchanged. |
| ESLint over changed TS/TSX files, plus `git diff --check` | Pass. |
| Scoped strict TypeScript graph rooted at `admin/test/finance-session-chrome.test.ts` | Pass before the focused browser replay, using ES2022/Bundler, noUncheckedIndexedAccess and unused checks. This is not a full admin/workspace declaration check. Vite compiled the exercised React surfaces from source. |
| `chrome-copy.mjs` | `source-final/copy-audit.json`: zero announcements within the scope above. |

## Screenshots and direct inspection

`screenshot-pairs.json` enumerates **190 matching actual-base/final pairs**, with
absolute paths, SHA-256, viewport/theme/language and source/tree receipts.
Fourteen byte-identical captures are excluded from the PR upload list. Twelve
additional locale states have no equivalent prior shared-language Save/readback
state; their Before cells say so. `screenshot-pairs.md` supplies the required
two-column Before/After upload list. The coordinator must upload the image
files and embed the resulting GitHub URLs in the unified PR; this sub-agent did
not create a PR or upload screenshots. No screenshot is tracked.

Matching examples, relative to the evidence root:

| Before | After |
| --- | --- |
| `before-final/finance_menu-{1280,390}.png` | `after-accepted/finance_menu-{1280,390}.png` |
| `before-final/retail_menu-{1280,390}.png` | `after-accepted/retail_menu-{1280,390}.png` |
| `before-final/readonly_menu-{1280,390}.png` | `after-accepted/readonly_menu-{1280,390}.png` |
| `before-final/rollout_review-{1280,390}.png` | `after-accepted/rollout_review-{1280,390}.png` |
| `before-final/account_locale-{1280,390}.png` | `after-accepted/account_locale-{1280,390}.png` |
| `before-final/invoice_settings-{1280,390}.png` | `after-accepted/invoice_settings-{1280,390}.png` |

Direct pixel inspection covered the three menu families at desktop/phone,
the original base phone menu, Retail recovery, customer/supplier header marks,
availability before/after, the English/Czech language editor and preference
rollback, invoice settings at both widths, receipts' phone upload/Help/footer,
statements' checklist action and source document pixels. This is scoped visual
evidence, not a claim of manual inspection of every financial layout.

All seven exact embedded SVGs were independently rendered and viewed:
`assets/asset-{dde08a0cc231,fe07f5a98768,6bfb3c45ed08,90837c0413f8}.png`
(four charts), and
`assets/asset-{d0caa0bbbe04,56a764cd3464,2f23cd883dbd}.png`
(OfficeLab, Harbour Cafe, Studio Power). `assets/inventory.json` records full
hashes and decoded text; none embeds another raster image. Their financial
facts remain intact and no implementation watermark is visible. This asset
cleanup already existed at base and is not attributed to this branch.

Other directories under the evidence root are interrupted/failed harness
attempts, not acceptance runs. Initial fixture issues included unbounded image
decoding, normalized retained addresses, translated navigation names, lazy menu
readiness and phone-only recovery geometry. The durable runner now uses fresh
pages, bounded decode waits and the real device-specific entry points. No
stuck product item was canceled, deleted or hand-edited.

## Self-review

Security/architecture: no financial API/backend/provider/OCR or identity store,
no permission change, no copied SSO profile, no new financial mutation authority.
The only shared persistent language authority remains LocalizationProvider.
All existing reducer fields, file callback/epoch/team fences, committed ledger,
business, receipt and settings contracts remain; business edits are two seed
strings only. The menu model shares the existing navigation framework and the
language edit uses existing draft infrastructure. Changed code files remain
under 500 lines.

Brief/copy/UI: no extra metrics, catalog, reset, grouped heading, assistant,
Help, overlay or navigation framework. New Nessie controls/help have all seven
translations; imported English prose is retained. Authored data, all routes and
scenario maps are unchanged. Benchmarks were not re-audited. Shared integration
instructions above identify every cross-owner hunk; retain the authored-copy
boundary and its inventory call together when integrating.

## Limits and retained work

The coordinator owns final integration, complete page-family layout acceptance,
other functional domain findings, the unified PR and post-fix benchmark/accountant
review. This branch does not establish live SSO, provider/OCR, native,
financial-backend or Czech/UK accountant readiness. L20-006's actor picker-row
identity remains with shared row presentation; its header portion is preserved.
