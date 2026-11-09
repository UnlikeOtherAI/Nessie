# Finance layout review 12: reconciliation

The phone Statements header needs fixing first. Its long primary action takes
the title's space and breaks the account name into fragments. The remaining
work is shared presentation: record rows, form controls, action styling and
compact reconciliation decisions. Keep matching and statement inspection as
pages. None of these findings requires financial APIs or new calculations.

## Ownership and revisions

- Reviewer worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-951ad2a3`.
- Branch: `t3/review-finance-reconciliation`.
- Worktree base HEAD: `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- Requested product base: `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Current product source reviewed: `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`.
  Source was read with `git show` in the coordinator integration worktree,
  `C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`.
  Mutable files in that worktree were not used as final product evidence.
- Read the committed group-12 inventory, both authored desktop/mobile JSON
  variants, renderer, presentation adapter and copy cleanup. Read `AGENTS.md`,
  the UI design skill, design-system standard/catalog, navigation overview,
  overlay contract, relevant native-shell header/overlay contract and Finance
  mock guide. Fetched/read the internal Unslop skill through `gh api`.
- This commit owns only this report. No product, generated data, shared docs,
  dependency, server, build, database, native app or other review was changed.
  No delegation, PR, merge or watch was started.

## Evidence key and coverage

All listed images were opened individually with `view_image`; these are visual
judgments, not a count-only or text-presence audit. Paths below use these exact
external roots:

- **A**: `D:\BuildArtifacts\nessie\finance-shared-help-20261107\after`.
  Filenames `<id>-1280.png` and `<id>-390.png`; source
  `27f06782de29deee515d89f23780045abce49250`. These show the settled sidebar and
  shared Help/chat doorway. They are first-fold evidence, not proof of the final
  shell at revision `28ae7f94`.
- **B**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\before`.
  Filenames `<id>-<width>-<segment>.png`; source `edfd1961` as supplied by the
  coordinator. The completed manifest records capture-harness revision
  `4ecd9d758e0b87b871e4961e3c43192e6f866401`. Inspected every available segment
  for all 30 assigned page/width pairs. Most have segment `0`; matching on the
  phone also has `1` at scrollTop 14; the November statement on the phone also
  has `1` at scrollTop 110. These captures show a sidebar skeleton and omit the
  settled shared Help control, so they establish Finance body/header geometry,
  not complete shell readiness.
- **C**: `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout\after`,
  source `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`, confirmed by the completed
  `results.json`. Capture-harness revision: `9247c184236d96f708a925b36139549fe5a11b81`.
  All 30 desktop/phone segment-0 images were individually inspected. The final
  manifest contains every assigned page/width with segment `0` only. Like B,
  desktop captures show a sidebar skeleton and the settled shared Help/chat
  control is absent.

The removed mock banner, reset and All mock screens links visible in A/B are
owned by the committed copy cleanup. Ignore their occupied space when deciding
the final layout. Do not restore them or replace them with other implementation
announcements. None of the 15 assigned screens contains a source image node;
there is no embedded-image copy finding in this tranche.

## Canonical source comparison

All file/line references here are at product source revision `28ae7f94`, unless
another revision is stated. The current normal Nessie implementations, rather
than recollection, establish the proposed owners:

| Pattern | Current source evidence | Consequence for reconciliation |
| --- | --- | --- |
| List page | `admin/src/pages/comms/CommsContactsPage.tsx:256` composes `ListToolbar`; `:371` opens `PageBody`; `:391` renders `ContactsTable`; `:408` places `PageFooter` after the body, with `PaginationFooter` at `:410`. | Use existing list primitives. Add a toolbar only for a useful authored filter/search, not to decorate a two-item list. |
| Record table | `admin/src/components/shared/DataTable.tsx:35` defines alignment/responsive columns; `:98` and `:104` define row navigation/disclosure; `:306` implements keyboard opening; `:338` applies right-aligned tabular numbers. | Financial comparison rows belong in a real table with named columns and the authored detail destinations. |
| Phone table | `DataTable.tsx:123` describes `stackBelowSm`; `docs/standards/design-system.md:256` distinguishes a decision table that stacks from a scan table that scrolls. | Preserve dates, references, signs and amounts when folding columns. Avoid a miniature desktop table at 390 px. |
| Non-tabular records | `admin/src/components/shared/RowList.tsx:15` defines record lists; `:159` provides a trailing lane and `:179` a subtitle; `:205` distinguishes link/button/plain rows. | A single difference candidate or two statement objects can use `RowList`/`Row`; a table header is not needed for one candidate. |
| Normal directory exception | `admin/src/components/features/comms/contacts/ContactsTable.tsx:160` builds columns and `:199` calls `DataTable` without `onRowClick`; its primary cell owns navigation. | A disclosure is required where the row opens an authored detail, not on every selectable checkbox record regardless of its purpose. |
| Body/footer ownership | `admin/src/components/shared/PageBody.tsx:39` owns the scroller; `:50` defines the sibling footer; `:76` defines an unframed `Section`. | Keep one body scroller and no nested cards. Any genuine pager goes outside it. |
| No unnecessary pager | `admin/src/components/shared/PaginationFooter.tsx:53` suppresses a one-page list at the default size. | The current two-statement and six-entry datasets need no pager. No pagination defect was found in this tranche. |
| Fields/errors | `admin/src/components/shared/FormField.tsx:61` wires label/help/error context; `admin/src/components/shared/FormControls.tsx:55` consumes it in `Input`. | Keep the existing field IDs, native date/file semantics and local callbacks while reusing their styling and accessible descriptions. |
| Compact create | `admin/src/components/features/comms/crm-records/CreateCrmRecordDialog.tsx:60` uses `Dialog size="lg"`, pending dismissal and a shared body; `:81` closes before navigating to the new record. | Date/balance setup and the reason for reopening fit a shared dialog. Subsequent comparison/editor work retains its own page. |
| Large editor | `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:147` owns the page header, `:157` the body, `:186` URL-backed sections and `:214` the full record form. `CrmRecordForm.tsx:198` renders its fields with feedback. | Matching multiple entries remains a page. Do not compress a receipt, invoice or transaction editor reached from it into a confirmation popup. The CRM's autosave/API policy is not imported into this frontend-only Finance flow. |
| Dialog/confirmation | `admin/src/components/shared/Dialog.tsx:154` uses the shared overlay hook, `:168` the portal, and `:225` the modal owner; its footer scroll contract is at `:226`. `ConfirmDialog.tsx:70` implements a two-action decision. | Use the existing focus/Back/Escape/restore contract. A reason field plus three authored outcomes needs `Dialog`, not a two-button `ConfirmDialog`. |
| Actions/header | `docs/standards/design-system.md:683` owns `.admin-button` roles. `admin/src/components/shared/ScreenHeader.tsx:120` contributes one shared Help/chat action. `ResponsivePageHeader.tsx:158` uses measured overflow. | Keep one icon/header/help system. Body actions must share the canonical button contract; do not add a second Finance header. |

## Ranked findings

### L12-001 — High: the Statements creation action breaks the phone title

**Affected nodes:** `statements` desktop `row_6714`, `heading_6710`,
`button_6713`; phone `m_statements` `row_15903`, `heading_15899`, `button_15902`.

**Visual evidence:** `A\statements-390.png`,
`B\statements-390-0.png` and copy-cleaned `C\statements-390-0.png`. C still
breaks “statements” across lines even
without the shared Help button visible. Desktop `B\statements-1280-0.png` and
`C\statements-1280-0.png` fit.

**Current versus expected:** The long “Reconcile another statement” primary
action leaves a very narrow title lane. The earlier settled-shell capture is
worse because More also takes space. The account name/title should remain
readable while the creation action stays reachable. This is not a request to
truncate away the account context or add a second action row.

**Root and smallest fix:** `FinanceMockScreen.tsx:83` maps the authored action to
an unabridged primary descriptor and `:88` enables title wrapping. The shared
`responsive-page-header-layout.ts:42` deliberately never collapses primary
actions (`:44`), so lowering priority alone cannot fix this. Give this Finance
creation action a compact registered icon and its full accessible label on a
narrow bar, or a short translated visible label such as “Reconcile”, through
the existing shared descriptor/presentation path. Keep the full desktop label,
the exact callback and authored Back. Do not weaken every header's primary
policy to fix this one label.

**Verify:** Accounts → Statements → creation action → setup, then authored Back;
at 390 px inspect with shared Chat available and More open/closed, long text
preference, and at 1280 px. Check that the full action name is available to
assistive technology. New Nessie wording needs all seven translations.
Frontend-only; no backend conflict.

### L12-002 — Medium: entry and statement records bypass shared row layouts

**Affected exact body nodes, shared by desktop and `m_` variants:**

- `reconcile_match`: `checkbox_2646`, `checkbox_2647`, `checkbox_2648`,
  `checkbox_2649`, `checkbox_2650`, `checkbox_2651`.
- `statement`: enclosing `section_2638`; records `section_2607`,
  `section_2613`, `section_2619`, `section_2625`, `section_2631`, `section_2637`.
- `statement_october`: `section_2726`, `section_2732`.
- `statements`: `section_2937`, `section_2738`.
- `reconcile_difference`: `section_1839`.

**Visual evidence:** Both widths of A/B/C for each affected page, particularly
`B\reconcile_match-1280-0.png`, `B\reconcile_match-390-0.png` and `-1.png`,
`B\statement-1280-0.png`, `B\statement-390-0.png` and `-1.png`, and
`B\statements-390-0.png`. Current `C\reconcile_match-390-0.png` and
`C\statement-390-0.png` show all end actions in one viewport after the banner
removal; the row presentation issue remains.

**Current versus expected:** Matching is six widely spaced checkbox sentences;
amounts/dates shift horizontally with the description instead of forming
scannable columns. Statements and the difference candidate use a separate
hand-built row implementation. They already have chevrons and readable values;
this is a shared-pattern/scanability defect, not a claim that their destinations
are missing. On the phone the first Statements row gives its status a large
trailing lane while the closing balance wraps into the left lane.

**Root and smallest fix:** `MockNodes.tsx:61` renders interactive sections as
generic wrapping `div role="button"` rows; `:73` adds a separate stack gap.
`MockFields.tsx:12` renders each matching entry as a standalone touch checkbox.
Adapt explicit authored node IDs to the existing record families:

- Matching: `DataTable` with a compact selection column and named entry/date/
  amount cells. Use the existing `Checkbox`, preserving every selection and
  authored outcome. Fold supporting values into the primary cell or use the
  shared decision-table stack at 390 px. These selection-only rows have no
  authored navigation action: do not invent a chevron that only toggles them.
- Statement entry pages: one shared `DataTable` record presentation with
  right-aligned tabular amounts and the existing per-record navigation through
  the standard disclosure. No outer card and no inline-expanded detail.
- The two statement objects and the one difference candidate: shared
  `RowList`/`Row` title/subtitle/trailing/disclosure, with status and value
  allowed to wrap without squeezing the identifying text. These are legitimate
  small-list exceptions to a multi-column table, not new custom row markup.
  `RowList.tsx:275` truncates its subtitle, so put decision-critical long
  metadata in the existing wrapped `children` slot rather than silently losing
  the closing balance, entry count or unmatched amount. Supply the existing
  shared chevron icon in the trailing lane; `Row` does not add one by itself.

Keep the current two/six-item lists unpaged; no new toolbar or filter is needed.
If an authored paged variant is introduced separately, its `PaginationFooter`
must be a `PageFooter` sibling after `PageBody`, as in Contacts.

**Verify:** Open every statement/October entry and return; open the difference
refund and return. Check matching checkbox keyboard/touch selection without
accidentally opening a row, then remaining-refund, pause/resume and difference
paths. At 390 px inspect the last rows and action groups after scrolling.
Retain all references, signs, currencies, dates and existing authored targets.
Frontend-only; arbitrary recomputation and financial posting are outside scope.

### L12-003 — Medium: setup/reopen fields use a parallel form contract

**Affected nodes in both variants:** `reconcile` `input_829`, `input_830`,
`upload_832`; `reconcile_card` `input_1854`, `input_1855`; `reconcile_eur`
`input_1845`, `input_1846`; `reconcile_reopen` `input_902`.

**Visual evidence:** A/B/C at both widths for these four pages. In particular
`B\reconcile-1280-0.png` shows the date/balance alignment and the separately
styled upload/help; `B\reconcile_reopen-390-0.png` shows the reason field.

**Current versus expected:** Labels are visibly above their fields and their
`htmlFor` links are present; those are passes. But the renderer rebuilds input
styling, label typography and help rather than using normal Nessie fields.
`MockFields.tsx:11` defines bespoke classes; `:15` builds the wrapper; `:25`
renders bare inputs; `:27` renders help without an associated description ID.
There is no authored field-error state in these four screens, so no screenshot
is claimed to demonstrate an error announcement failure.

**Smallest fix:** Render `FormField` with the existing pinned finance field ID
and shared `Input`/other `FormControls`. Put the existing help in `FormField.help`
so it is described by the field. Pass through date/number/file attributes and
callbacks, preserve the optional attachment and browser-local values. Use the
shared error slot for an existing authored constraint/outcome; do not invent
validation rules or a financial backend. Keep the main setup's aligned
two-column desktop/one-column phone arrangement when presented at that width.

**Verify:** Focus each label/field, edit date and signed GBP/EUR closing balance,
choose/cancel a local file, edit the reopen reason, and take both continue and
cancel/Back paths. Check label, help and any applicable existing error
association in the accessibility tree. File selection remains a human-picker
boundary. Frontend-only; no new validation or provider operation is requested.

### L12-004 — Medium: Finance buttons use text colour as primary fill and stretch by accident

**Affected body action IDs in both variants:**

| Screen | Exact action nodes |
| --- | --- |
| `reconcile` | `button_834`, `button_835` |
| `reconcile_card` | `button_1856` |
| `reconcile_card_ready` | `button_1858` |
| `reconcile_difference` | `button_1840`, `button_1841`, `button_1842` |
| `reconcile_eur` | `button_1847` |
| `reconcile_eur_ready` | `button_1849` |
| `reconcile_match` | `button_2652`, `button_2653`, `button_2654` |
| `reconcile_paused` | `button_861`, `button_862` |
| `reconcile_ready` | `button_869`, `button_870` |
| `reconcile_reopen` | `button_903`, `button_904`, `button_3237` |
| `statement` | `button_2639`, `button_2640` |
| `statement_card` | `button_1861` |
| `statement_eur` | `button_1852` |

**Visual evidence:** Both A/B/C widths for every row above. The clearest wide
examples are `B\reconcile_card-1280-0.png`,
`B\reconcile_eur_ready-1280-0.png`, `B\reconcile_reopen-1280-0.png` and
`B\statement_card-1280-0.png`: one-line controls span the whole work area.
Compare the dark body primary with the canonical accent-filled header action
in `B\statements-1280-0.png` under the same captured palette. The same dark
fill and accidental wide stretch remain in C for those screens.

**Root and smallest fix:** `MockNodes.tsx:29` creates its own button contract;
`:31` fills primaries with `--tx` instead of the shared `--accent` role. Buttons
that are direct children of a grid stretch, unlike the same action inside a
`row`. Use `.admin-button` with its canonical primary/secondary/danger role,
retain IDs, callbacks and minimum touch sizes, and put standalone actions in
the shared action layout or give them intentional alignment. Wide screens
should use content-sized actions; a phone may deliberately use a full-width
action where useful. A dialog's footer owns alignment after L12-005. Do not
replace stateful controls or disclosures with ordinary buttons.

**Verify:** At both widths compare form/decision actions with the normal shared
buttons in the same theme; inspect keyboard focus, hover, disabled treatment
where authored, 44 px touch targets and wrapped action groups. Recheck one dark
theme through the existing fixture when the coordinator implements the shared
renderer change. No new controls, copy, backend or financial effects are needed.

### L12-005 — Medium: compact setup and confirmation decisions occupy full route pages

**Affected body nodes in both variants:**

- `reconcile`: `grid_831`, `input_829`, `input_830`, `upload_832`,
  `paragraph_833`, `row_836`.
- `reconcile_card`: `paragraph_1853`, `input_1854`, `input_1855`, `button_1856`.
- `reconcile_eur`: `paragraph_1844`, `input_1845`, `input_1846`, `button_1847`.
- `reconcile_ready`: `row_867`, `stat_864`, `stat_865`, `stat_866`,
  `paragraph_868`, `row_871`.
- `reconcile_card_ready`: `paragraph_1857`, `button_1858`.
- `reconcile_eur_ready`: `paragraph_1848`, `button_1849`.
- `reconcile_reopen`: `paragraph_901`, `input_902`, `row_905`, `button_3237`.

**Visual evidence:** All seven pages in A/B/C, desktop and phone. For example,
`B\reconcile_card_ready-1280-0.png` is one sentence and one action;
`B\reconcile_reopen-390-0.png` contains one reason and three decisions. This
finding follows the task's compact-dialog requirement; whitespace alone is not
a reason to add content or force every sparse read page into a popup.

**Smallest fix and boundaries:**

| Task | Proposed owning pattern | Preserve |
| --- | --- | --- |
| Statement setup for Main/card/Euro | One shared `Dialog size="lg"` form parameterised by authored account/currency and optional attachment/import controls. Use its scrolling body/fixed footer when needed on phones. | Date/balance, Main's optional attachment and Import statement branch, exact next/Back outcomes; no invented attachment on card/Euro. |
| Ready to finish, all three accounts | Non-destructive `ConfirmDialog` where its two-action contract fits; Main's existing three comparison facts and six-entry/date sentence can be its body. A regular `Dialog` is acceptable if needed to retain the authored review action explicitly. | Finish and review/Back; Main's zero difference, card's negative balance and Euro's currency. Do not add an extra confirmation after this existing decision. |
| Reopen a reconciled statement | `Dialog size="lg"` with `FormField` reason and an action footer. | Reopen, Keep reconciled, and Reopen and edit OfficeLab. Three outcomes do not fit a two-button `ConfirmDialog`. |

Retain stable imported route addresses as route-owned dialog states using the
existing navigation framework; a direct link must restore its owning account/
statement context. Dismissal follows the current authored cancel/Back target.
When Import or transaction editing opens a page, close/cover the dialog through
the shared framework and restore the expected context on Back. Shared Help,
automatic assistant and WebMCP must remain reachable through the shared overlay
owner, not a new Finance rail. Do not force `reconcile_match`, the difference
investigation, or a large transaction/receipt editor into these dialogs.

**Verify:** Enter each dialog from its real account/statement doorway and by
direct address; confirm and cancel; Escape/scrim/browser Back; keyboard focus
trap and focus return; phone scrolling with footer reachable. Take Main's
Import branch and the OfficeLab edit branch, then return. Verify shared Help
and ordinary page-tool references in the open dialog. All effects remain the
existing authored sample outcomes. No API, identity, permission or native change
is requested.

## Every assigned page: disposition

In this table A means both individual first-fold images, one per stated width.
B lists every full-scroll segment viewed, not a representative sample. The
evidence roots and revisions above apply to every filename. Every C page/width
has segment `0` only and was visually inspected.

| ID / title | Desktop evidence viewed | Phone evidence viewed | Current layout verdict and proposed owner | Create/edit decision | Findings |
| --- | --- | --- | --- | --- | --- |
| `reconcile` — Reconcile Main account | A `reconcile-1280.png`; B `reconcile-1280-0.png`; C `reconcile-1280-0.png` | A `reconcile-390.png`; B `reconcile-390-0.png`; C `reconcile-390-0.png` | Readable labels, aligned date/balance; preserve optional upload and import explanation. Shared field/action form in one dialog. | Compact setup dialog; matching remains a page. | L12-003, L12-004, L12-005 |
| `reconcile_card` — Reconcile Company card | A `reconcile_card-1280.png`; B `reconcile_card-1280-0.png`; C `reconcile_card-1280-0.png` | A `reconcile_card-390.png`; B `reconcile_card-390-0.png`; C `reconcile_card-390-0.png` | Two fields plus oversized wide CTA; reuse the account/currency setup form. | Compact setup dialog. | L12-003, L12-004, L12-005 |
| `reconcile_card_ready` — Company card · ready to reconcile | A `reconcile_card_ready-1280.png`; B `reconcile_card_ready-1280-0.png`; C `reconcile_card_ready-1280-0.png` | A `reconcile_card_ready-390.png`; B `reconcile_card_ready-390-0.png`; C `reconcile_card_ready-390-0.png` | Clear signed balance/zero difference; one-action full-width page should be a shared bounded decision. | Finish confirmation dialog. | L12-004, L12-005 |
| `reconcile_difference` — Resolve £24.60 difference | A `reconcile_difference-1280.png`; B `reconcile_difference-1280-0.png`; C `reconcile_difference-1280-0.png` | A `reconcile_difference-390.png`; B `reconcile_difference-390-0.png`; C `reconcile_difference-390-0.png` | Warning severity, refund amount and all three choices are readable. Use shared `RowList` candidate and canonical actions. Keep investigation context. | Investigation page; linked correction/transaction editors keep their appropriate full pages. | L12-002, L12-004 |
| `reconcile_eur` — Reconcile Euro account | A `reconcile_eur-1280.png`; B `reconcile_eur-1280-0.png`; C `reconcile_eur-1280-0.png` | A `reconcile_eur-390.png`; B `reconcile_eur-390-0.png`; C `reconcile_eur-390-0.png` | Same two-field setup as card with EUR preserved; reuse parameterised shared form. | Compact setup dialog. | L12-003, L12-004, L12-005 |
| `reconcile_eur_ready` — Euro account · ready to reconcile | A `reconcile_eur_ready-1280.png`; B `reconcile_eur_ready-1280-0.png`; C `reconcile_eur_ready-1280-0.png` | A `reconcile_eur_ready-390.png`; B `reconcile_eur_ready-390-0.png`; C `reconcile_eur_ready-390-0.png` | Readable EUR balance/zero difference; same bounded finish decision as card. | Finish confirmation dialog. | L12-004, L12-005 |
| `reconcile_match` — Match statement entries | A `reconcile_match-1280.png`; B `reconcile_match-1280-0.png`; C `reconcile_match-1280-0.png` | A `reconcile_match-390.png`; B `reconcile_match-390-0.png`, `reconcile_match-390-1.png`; C `reconcile_match-390-0.png` | Useful three-balance comparison; labels/amounts/dates need selectable `DataTable` records. All six checks and three end actions seen, including bottom segment. No pager. | Full matching page; no forced modal. | L12-002, L12-004 |
| `reconcile_paused` — Reconciliation saved | A `reconcile_paused-1280.png`; B `reconcile_paused-1280-0.png`; C `reconcile_paused-1280-0.png` | A `reconcile_paused-390.png`; B `reconcile_paused-390-0.png`; C `reconcile_paused-390-0.png` | Status sentence distinguishes saved progress from reconciled state; Continue/Back fit. Keep this concise result and shared actions; no extra cards. | Not applicable: saved-progress result, not a create/edit form. | L12-004; otherwise page-specific layout pass |
| `reconcile_ready` — Main account · ready to reconcile | A `reconcile_ready-1280.png`; B `reconcile_ready-1280-0.png`; C `reconcile_ready-1280-0.png` | A `reconcile_ready-390.png`; B `reconcile_ready-390-0.png`; C `reconcile_ready-390-0.png` | Three comparison facts wrap readably to 2+1 on phone; retain them and six-entry/date sentence in bounded finish decision. | Confirmation dialog with review path. | L12-004, L12-005 |
| `reconcile_reopen` — Reopen Statement to 3 November? | A `reconcile_reopen-1280.png`; B `reconcile_reopen-1280-0.png`; C `reconcile_reopen-1280-0.png` | A `reconcile_reopen-390.png`; B `reconcile_reopen-390-0.png`; C `reconcile_reopen-390-0.png` | Consequence, reason and three outcomes fit a shared form dialog; standalone OfficeLab action currently stretches. | Reason/action dialog, then full transaction editor for the edit branch. | L12-003, L12-004, L12-005 |
| `statement` — Statement to 3 November | A `statement-1280.png`; B `statement-1280-0.png`; C `statement-1280-0.png` | A `statement-390.png`; B `statement-390-0.png`, `statement-390-1.png`; C `statement-390-0.png` | Reconciled status and closing balance readable; six navigable records should use shared financial table/disclosure. Both bottom actions inspected. No pager. | Retain durable read/detail page. | L12-002, L12-004 |
| `statement_card` — Company card · Statement to 3 November | A `statement_card-1280.png`; B `statement_card-1280-0.png`; C `statement_card-1280-0.png` | A `statement_card-390.png`; B `statement_card-390-0.png`; C `statement_card-390-0.png` | Status, negative closing balance/date and wrapping title are readable. Do not invent entries to fill blank space; fix wide action alignment only. | Not applicable: retain read/detail page. | L12-004; otherwise page-specific layout pass |
| `statement_eur` — Euro account · Statement to 3 November | A `statement_eur-1280.png`; B `statement_eur-1280-0.png`; C `statement_eur-1280-0.png` | A `statement_eur-390.png`; B `statement_eur-390-0.png`; C `statement_eur-390-0.png` | Status, EUR closing balance/date and title are readable. Same shared summary pattern as card; no invented data. | Not applicable: retain read/detail page. | L12-004; otherwise page-specific layout pass |
| `statement_october` — October statement | A `statement_october-1280.png`; B `statement_october-1280-0.png`; C `statement_october-1280-0.png` | A `statement_october-390.png`; B `statement_october-390-0.png`; C `statement_october-390-0.png` | Clear two-entry history slice and signed amounts; consolidate onto the shared entry table. Preserve `paragraph_2944`: it explains earlier movements, not implementation/mock status. No pager. | Not applicable: retain historical detail page. | L12-002; otherwise content/hierarchy pass |
| `statements` — Main account · statements | A `statements-1280.png`; B `statements-1280-0.png`; C `statements-1280-0.png` | A `statements-390.png`; B `statements-390-0.png`; C `statements-390-0.png` | Desktop fits; phone title fails. Shared two-object `RowList` for In progress/October, readable status lane, compact shared header action. No search/pager needed. | Owning list page; creation opens setup dialog. | L12-001, L12-002 |

## No-change decisions and limits

- **No completely unchanged page is recommended:** the shared body-button issue
  affects 13 pages, and the remaining two (`statement_october`, `statements`)
  have the shared-row finding. This does not mean every page needs a redesign.
- **No extra page-specific structure/content change:** `reconcile_paused`,
  `statement_card`, `statement_eur` and `statement_october`, beyond the mapped
  shared action/row changes. Their existing content answers its decision.
- **Keep:** the two/six-item lists without paging; the current body status
  placement below the header; the Main balance comparison's useful facts;
  warning severity; statement date/currency/signs; existing disclosures and
  authored destinations. No nested-box defect was observed in these pages.
- A/B/C are existing headless browser evidence on Windows, inspected here through
  local images. This reviewer did not run a browser journey or click controls.
  The verification steps above are required implementation checks for the
  coordinator, not results claimed by this report. No live SSO, backend,
  provider, money posting, arbitrary financial computation, native installation,
  keyboard/focus interaction, or dark-theme behavior was exercised here.
- Preserve selected-team/view-only boundaries, the superuser rollout, flat
  Finance menu/icons, authored Back and shared Help/global assistant/WebMCP.
  The review index routes are excluded. The functional auditors retain behavior
  ownership; this report makes no claim that an authored outcome was executed.

## Final evidence and validation

- Reviewed **15 distinct pages, all 30 desktop/phone layouts**: A has 30 images,
  B has 32 full-scroll segments, and C has 30 full-scroll segments; **92 distinct
  image files** were actually opened with `view_image`. No contact-sheet count
  substitutes for individual inspection.
- **Assigned screenshot gaps: none.** All B/C segments for these routes in the
  available manifests were viewed. C has one segment per layout; only B needs
  the additional phone matching/November-statement segments. No first-fold
  limitation remains for the assigned Finance bodies. Shared shell readiness,
  live interactions and other limitations above remain unverified.
- Visual source revisions: A `27f06782de29deee515d89f23780045abce49250`,
  B `edfd19611e5fc4f5a8ca204300c59ac8f636d802`,
  C `28ae7f94a73a8b2800e1033e348d0b7837ee99d8`. Current renderer/data and
  canonical source comparisons use `28ae7f94`; reviewer base remains
  `fb8e7bf570c6b24706d88ebfc86517765ef3ba50`.
- External evidence ledger:
  `D:\BuildArtifacts\nessie\finance-completeness-20261107\layout-review\12-reconciliation\viewed-images.json`.
  It records each viewed filename, source revision, and full-scroll coordinates
  where available. No screenshots were added to Git.
- Checked all 15 disposition rows against the assignment and parsed both source
  variants selectively. Confirmed zero image nodes across content/context/help
  overlays for the assigned variants. `git diff --cached --check` passes. No
  product build, test suite or server was run for this report-only change.
- Delivery branch: `t3/review-finance-reconciliation`. The final response supplies
  the full pushed report commit hash.
