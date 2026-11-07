# Finance mock adversarial review — 7 November 2026

Revision `56e48b2be8cc520b91bebb2fa3948aff9db75d83` (contains the Finance merge
`f8f38e4255`), Maxis, headless Chromium, the `admin/e2e/finance-mock` fixture on
port 6489. The fixture stubs shell auth; nothing here proves live SSO, a native
install or Site Agent admission. Raw captures:
`D:\BuildArtifacts\nessie\finance-adversarial-opus-20261107`.

`admin/e2e/finance-mock/audit-repro.mjs` asserts the authored behaviour for each
confirmed defect below. It reproduced 20 of 22 cases at this revision. Only the
two no-backend-request checks passed. Run it locally with `FINANCE_EVIDENCE_DIR`
and `FINANCE_SOURCE_REVISION`; it is not a CI suite.

## Findings, most severe first

1. **High — scenario menus leak across team and access.** The source has three
   Finance menus: Studio (461 pages), Retail (20 `retail_*` pages) and read-only
   (10 `readonly_*`/`permission_readonly` pages). `FinanceSidebarNav.tsx:21-27`
   always renders the Studio routes; `finance-mock-source.mjs:37-41` reads the
   authored menu only to pick a highlight. From `retail_receipts`, Receipts opens
   Studio `receipts` labelled "Northstar · Studio". From `readonly_receipts` it
   opens the full-access list with Add receipts. Nothing is highlighted in those
   scenarios. Remedy: emit each screen's authored menu routes and render the
   current screen's set; keep the last set in the mock store for the phone root.
2. **High — Back revisits completed steps.** Every authored action is a push
   (`FinanceMockScreen.tsx:33`), and `ScreenHeader.tsx:192-197` replaces the
   authored Back with the resolver's predecessor pop because Finance never sets
   `flowOwnsBack`. 518 desktop screens' authored Back targets are ignored. Back
   from `invoice_issued` reopens `invoice_issue` with Issue invoice; Back from
   `invoice_paid` reopens `payment_create` with Record payment; `receipt_review`
   and `receipt_saved` alternate. Remedy: run the visible authored Back through
   `flowOwnsBack`, opened as a replacement; decide whether commit steps replace
   their confirm screen.
3. **Medium — two Back controls.** `FinanceMockScreen.tsx:59-60` takes the first
   `Back` regardless of visibility and turns the other into a header action:
   `agent_received` and `office_email_source`, both widths. `receipt_history`,
   `receipt_source` and `receipt_source_2` lose their stacked Back variants.
   Remedy: apply `visibleNode` to header nodes and descend into header stacks.
4. **Medium — phone conversation names the wrong agent.** 404 of 412 phone
   `Ask agent` buttons set only `finance_context`; desktop sets actor and task.
   After `m_agent_personal`, asking from `m_receipts` opens the CFO request but
   `m_agent_received` says "Personal assistant" and continues there. Remedy:
   correct the phone source pages (or normalise them to the desktop actions).
5. **Medium — phone titles are cut.** 92 of 547 phone headers truncate, beside a
   text "Help / chat" action: "Company card payment …" hides "recorded",
   "Studio Power · £100.00 pay…" hides the noun. Remedy: `wrapTitle`, or the
   compact icon help action `ScreenHeader` already uses.
6. **Medium — alert severity is lost.** `MockNodes.tsx:166` renders 46 warnings,
   2 errors, 6 successes and 5 infos as one neutral `role="status"` box, so
   `receipt_failed` and `report_failed` are not announced as failures. Alerts,
   badges, skeletons and checkboxes are hand-rolled beside the shared `Notice`,
   `Pill`, `Skeleton` and `Checkbox` primitives. Remedy: map variants to `Notice`
   tones and roles; reuse the primitives.
7. **Medium — upload shows two selections.** `MockFields.tsx:118-122` echoes the
   chosen local filenames above an authored "Selected files" list of
   `OfficeLab.pdf` and `Locked_invoice.pdf`, then the flow continues with the
   samples. Remedy: drop the echo, or say the mock continues with sample files.
8. **Medium, decision — Finance is in everyone's navigation.** `nav-items.tsx`
   adds Finance unconditionally. On a 390px browser the tab bar keeps four items,
   so Computers moved under More (committed `main-navigation-390-*` captures).
   The README's flag and installation-superuser rollout rule is not applied to
   the mock. Decide whether every tenant should see it.
9. **Low.** Phones show two Finance menus: the shell root and the authored
   `finance_menu`/`retail_menu`/`readonly_menu` screens. The help sheet has
   Close plus Close panel and a second Help heading. Mock chrome takes about
   330 of 900px before phone content. The sent chat message never appears;
   "Requested action" shows "Ask agent" or "Ask about Finance". Long prefilled
   phone inputs clip (`agent_send`, `agent_export`, `agent_report_request`,
   `invoice_settings`). Non-receipt screens all use the credits icon. The new
   `finance` product-usage area is undocumented in
   `docs/testing/product-usage.md`; collector acceptance was not checked.

## Intentional mock limitations

Outcomes ignore typed filters, search, selects and file contents; agent replies
are fixed; the desktop help pane is open by default as authored; phone tab bars
collapse into the shared `TabBar` select; imported copy stays English.

## Earlier fixes rechecked

Static totals render as text; the chat field starts empty; Reset clears the file
input; phone Overview has its own address; steppers are one-based
(`import_upload` 1, `import_mapping` 2, `import_preview` 3); all seven calendar
columns render and a chosen day carries to `transactions_calendar_day` at both
widths; `report_activity` shows every authored cell at 1280px without clipping.

## What ran

- All 1,094 layouts at 1280px and 390px in their default state: every authored
  string visible at 1280px; at 390px only labels inside collapsed tab bars are
  absent. No runtime errors and no `/api/` requests.
- The existing 22 continuous journeys passed. Source parity,
  `lint:translations` and `lint:navigation-surfaces` passed.
- `turbo run test --filter=@nessie/admin`: 3,023 passed, 0 failed, no database.
- Screenshots viewed: about 25 targeted captures. The full contact-sheet set was
  not re-reviewed. Not exercised: widths between 768 and 1279px, dark theme,
  other locales, non-default state branches beyond the flows named above.
