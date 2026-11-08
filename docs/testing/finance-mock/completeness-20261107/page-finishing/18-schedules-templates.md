# Schedule and template page finishing

Group 18 owns the 25 pages below. This pass repairs the remaining presentation
and correction paths on the integrated Finance implementation. It does not
recount the historical functional findings as newly fixed financial behavior.

## Source and scope

- Prepared checkout: `C:\Users\ondre\.t3\worktrees\Nessie\t3-ae6f1cf0`.
- Branch: `t3/finance-schedules-templates-layout`.
- Required and actual starting HEAD: `ff358d2662a1e8be94da4d62e81eef4cea519e35`.
- Product verification revision/tree: pending final clean capture.
- External evidence: `D:\BuildArtifacts\nessie\finance-completeness-20261107\page-finishing\18-schedules-templates`.

Read the repository AGENTS and README, UI-design and internal Unslop skills,
navigation/overlays/native-shell contracts, design-system standard, Finance mock
guide, testing standard/focused gates, original layout and code-round-2 group 18
reports, and settings/shared-controls/compact-task integration reports. Ordinary
Nessie comparisons are Contacts' body/footer, TriggerDetail's KeyValueList,
FormField/FormControls, RowList/DataTable and the shared Dialog/task presentation.
The explicit assignment excludes the UI skill's delegated reviewer step.
No ChatterBox tools were exposed; registration is not claimed.

## Implemented changes

- The named invalid schedule route uses the existing complete custom editor.
  Its initially rejected draft, subsequent edits, validation and Save all use
  the existing schedule record path. Back retains corrections in the ordinary
  editor; leaving that editor retains its existing checkpoint behavior. No
  second form, route family, recurrence calculation or schedule store is added.
- Schedule detail/results use one family facts descriptor and shared
  KeyValueList. The committed rule, first occurrence, limit, timezone and
  canonical preview remain inspectable after Save. Software recovery retains
  the explanation that missed occurrences need separate review.
- The authored page-2 body pager and stale selection/paging prose are removed.
  The existing PageFooter/PaginationFooter remains the sole paging surface.
- Template rows say Review template, identify the transfer destination or
  payee, omit empty separators, and allow the text action to wrap. The existing
  editor still owns Save and Use. Amount labels follow the editor account.
- Template and missed-entry rejection rules now return their rejected controls.
  The reducer and presentation consume that same result. Shared FormField
  associates the existing errors with the inputs; invalid Save commits nothing.
  Admission rules and canonical movement/occurrence IDs are preserved.
- New labels, recurrence readback and template errors have all seven locale
  entries. Stored financial names, enum values and imported prose retain their
  original language. Customer text never passes through authored-copy cleanup.

## Every assigned page

Pair names below mean `before/<name>-<width>-<segment>.png` beside
`after/<name>-<width>-<segment>.png`, at 1280 and 390, Nessie theme, height 900.
The results manifests enumerate all scroll segments and actual entry state.
Unchanged pages receive source/DOM inspection, not unnecessary screenshot pairs.

| Page | Disposition and concrete reason | Changed-state pair |
| --- | --- | --- |
| `schedule` | Changed: named committed recurrence facts replace the abbreviated repeat description; Edit/Pause/generated-entry actions retained. | `schedule` |
| `schedule_custom` | Already conforming: substantial shared form, conditional Ends controls, retained drafts and one Save; stays a page. | — |
| `schedule_custom_saved` | Changed: shared facts expose the saved interval and ending rule with the canonical dates. | `schedule_custom_saved` |
| `schedule_failed` | Already conforming: archived-account warning and separate repair, missed-entry and pause decisions; no decorative result panel. | — |
| `schedule_invalid` | Changed: disconnected sample inputs replaced by the ordinary complete correction form; rejected interval/date remain inline. | `schedule_invalid`, `schedule-end-invalid` |
| `schedule_new` | Already conforming: shared nine-field editor, currency-bound amount, visible preview and Save; a full page is justified. | — |
| `schedule_paused` | Already conforming: concise paused consequence and Resume/Back; existing entries remain intact. | — |
| `schedule_resume` | Already conforming: shared compact Dialog; missed-entry choice remains conditional and Keep paused is distinct from Resume. | — |
| `schedule_weekly` | Already conforming: shared weekday checkboxes/form/errors, conditional ending fields and one Save. | — |
| `schedule_weekly_saved` | Changed: shared committed rule/weekday/limit/date facts replace the compressed paragraph. | `schedule_weekly_saved` |
| `schedule_yearly` | Already conforming: month/day/leap-day controls, conditional endings and preview remain a substantial page. | — |
| `schedule_yearly_saved` | Changed: shared committed annual rule, policy, ending and date readback. | `schedule_yearly_saved` |
| `schedules` | Already conforming: canonical schedule records use shared responsive DataTable/disclosures and footer paging. | — |
| `schedules_empty` | Already conforming: short empty explanation and direct Create action; no statistics or dead paging. | — |
| `schedules_no_matches` | Already conforming: actual local Search and Clear recover the canonical shared list without deleting records. | — |
| `schedules_page_2` | Changed: canonical list heading, no body Previous button or obsolete selection prose; shared footer owns paging. | `schedules_page_2` |
| `software_missed_entry` | Changed: rejected amount/payee/date/account/transfer controls receive associated errors from the existing movement admission rule; full editor remains a page. | `missed-entry-invalid` |
| `software_missed_saved` | Already conforming: concise retained occurrence result and exact transaction doorway; no new success dashboard. | — |
| `software_schedule_edit` | Already conforming: existing full account-repair editor uses shared fields, preview and Save. | — |
| `software_schedule_fixed` | Changed: canonical committed schedule facts and separate missed-occurrence guidance; review/pause/list actions retained. | `software_schedule_fixed` |
| `software_schedule_paused` | Already conforming: sparse paused consequence and ordinary repair/resume doorway. | — |
| `template_edit` | Changed: name/amount errors attach to fields; account-bound default amount label; existing substantial editor and Save/Use remain. | `template-expense-invalid`, `template-amount-invalid` |
| `template_income` | Changed: required name/default amount errors attach to fields in the existing editor. | `template-income-invalid` |
| `template_transfer` | Changed: name/destination errors attach to fields inside the existing shared Dialog; Close/Escape/Back never apply the template. | `template-transfer-invalid`, `template-accounts-invalid` |
| `templates` | Changed: accurate Review action and meaningful payee/destination details in shared RowList; three complete records need no pager. | `templates` |

## Historical finding dispositions

| Finding | Current source disposition and overlap |
| --- | --- |
| L18-001 | Completed here for the named invalid route; normal editor field errors and removal of Check invalid interval were already integrated. Same root as the correction portion of C18-003/008, not a new financial engine. |
| L18-002 | Shared field/action primitives already integrated; this pass supplies rejected template/occurrence fields and retains that renderer on every assigned page. |
| L18-003 | Shared record rows already integrated; template action wording, destination details and wrapping finished here. C18-006/007 retain their existing canonical record behavior. |
| L18-004 | Shared footer existed; stale authored body pager remained. Removed here without adding another paging implementation. |
| L18-005 | Already integrated: conditional Ends fields and retained values. No recurrence/backend expansion. |
| L18-006 | Already integrated: Resume and Transfer use shared Dialog; other substantial editors stay pages. Dismissal remains distinct from financial actions. |
| L18-007 | Already integrated: shared field-row/subgrid aligns amount/date and help tracks. |
| L18-008 | Already integrated: immutable inventory contributes Templates guidance to its editors and the one shared Help. |
| L18-009 | Already integrated: shared menu-owner icon map supplies calendarClock to schedule pages and book to templates. |
| L18-010 | Already integrated: desktop inventory is the responsive body and shared KeyValueList renders named facts. This pass completes committed recurrence readback on results. |

Historical C18-001 through C18-010 were inspected against current code. The
integrated typed schedule/template collections, occurrence movement IDs,
generated-entry scope, checkpoint behavior and ordinary record doorways are
retained. Financial authority and benchmark acceptance remain with the
coordinator's independent reviewers; these layout findings are overlapping
presentation work, not ten additional functional closures.

## Homes and doorways

Scheduled entries owns the directory, New schedule, record details and recurrence
editors. Record rows open details; Edit reaches the existing appropriate editor;
Pause reaches its retained status and Resume dialog. Failed software exposes
active-account repair and a separate missed-entry review. That review reaches
its retained result and exact canonical transaction; generated entries return
to their owning schedule. Templates owns its existing directory and New action;
rows open review, Save returns to the list, and Use returns to the existing
originating transaction task. Shared Help/assistant remains the only help door.

## Verification and integration

Verification results, clean revision/tree, screenshot inspection and any failures
will be recorded here after the owned Maxis runs finish. No rendered approval is
claimed by this draft. The owned runners are
`admin/e2e/finance-mock/page-finishing/18-verify.ps1` and
`18-schedules-templates.mjs`; focused unit coverage lives in
`admin/test/finance-session-page-finishing-18.test.ts` and is discovered by the
existing Turbo `test:finance-session` task.

Shared existing-file hunks to preserve during integration:

1. `FinanceTable.tsx`: resolve an explicit facts-row value translation key and
   interpolation values; unchanged facts keep their existing raw value.
2. `finance-record-presentation.ts`: pass the already loaded immutable inventory
   to the existing schedule projection so its invalid route reuses the form.
3. `settings-runtime.ts`: obtain the current schedule editor error, including the
   named invalid route's initial rejected draft.
4. `schedule-model.ts`: alias the invalid route's fields to the custom editor,
   select its custom identity/kind and initialize its invalid draft only when no
   editor checkpoint exists.
5. `schedule-record.ts`: admit the existing custom Save ID on the invalid route;
   extract the unchanged occurrence-admission predicate into field issue metadata.
6. `schedule-form.ts`: reuse the custom body, render family facts, normalize the
   legacy page-2 presentation and apply occurrence field error metadata.
7. `template-record.ts`: extract the unchanged save validation, project rejected
   fields/account currency and accurate shared review rows.
8. Each of the seven `finance.json` locale files: add only the
   `schedulePresentation` namespace and three `validation` template errors.

The only new product module is the cohesive `schedule-presentation.ts` facts
descriptor. No route registry, reducer ordering, raw generated inventory,
financial store, native input, API, worker, database or provider was added.
The worktree/branch remain available for coordinator integration; this worker
does not create a PR, merge, watch or remove the prepared checkout.
