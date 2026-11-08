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
Studio exposes nine destinations, Retail's authored menu eight plus its Back,
and read-only two distinct destinations. Restricted access retains only Clients.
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
   routes. Existing field handlers, reducers, byte callbacks, team fences,
   footer geometry, Back and shared Help remain intact.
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

Final browser acceptance and screenshot inspection are pending in this report
revision. The final report will distinguish newly repaired findings from
inherited fixes and partial findings. No browser closure is claimed here.

The initial focused Turbo gate passed 134 unit cases, zero failures/skips,
with a dummy DATABASE_URL and no database coverage. Translation lint passed all
seven locales; navigation checks and source parity passed. Changed TypeScript
ESLint passed. The copy audit examined 1,094 authored layouts, 1,094 responsive
record projections and seven distinct embedded SVG assets; it found zero
implementation announcements while preserving financial proposal language.

Evidence root:
`D:\BuildArtifacts\nessie\finance-completeness-20261107\dependent\finance-chrome`.
The initial `before` directory is a partial interrupted fixture capture, not a
passing run. Its image-decode wait was unbounded; the harness now bounds it and
logs each page. Successful actual-base and final receipts will be listed here.

## Limits and retained work

The coordinator owns final integration, complete page-family layout acceptance,
all functional domain findings, the unified PR and post-fix benchmark/accountant
review. This branch does not establish live SSO, provider/OCR, native,
financial-backend or Czech/UK accountant readiness. L20-006's actor picker-row
identity remains with shared row presentation; its header portion is preserved.
