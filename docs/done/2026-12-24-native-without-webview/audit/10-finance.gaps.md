# 10-finance gaps (read-only audit)

Finance itself is INDEPENDENT on both platforms. It has its own API calls (`/api/v1/finance/*`), its own admission (`/api/auth/me` then `terms/status`), its own terms gate (`terms/accept`), its own menu and help sheet. A grep over iOS `ios/Finance` and Android `finance/` finds no use of `adminScreen`, `AdminSnapshot`, WebView or `nessie:*` bridge messages. The gaps are the doorways into it and one neighbouring setup surface.

### Finance has no doorway that works without the WebView
- Web: Clients menu row `admin/src/layouts/admin-shell/clients-menu/native-finance-doorway.ts`, added in `CommsSidebarNav.tsx:158-203` only when `isReactNativeWebView() && sectionFeatures.enabled('finance')`. The tab list comes from `nessie:navigation-tabs`.
- iOS: the Clients menu is a page-published `MenuColumnSnapshot` (`ios/MenuColumnView.swift`, `ios/PhoneStackWeb.swift`). The Finance row only exists because the web page publishes it. Finance screens themselves work (`mobile/modules/nessie-chat/ios/Finance/FinanceRoute.swift:1`).
- Android: `home/ReturningMenu.kt` has no Finance row (grep finds none). Only the web-published tab list or a deep link reaches Finance. The default `TABS` in `mobile/src/lib/tabs.ts` contains no finance.
- Kind: hands-back (page-fed doorway)
- API: `/api/auth/me` `context.allowedSections` already read natively (`ios/Finance/FinancePage.swift`, `android/.../finance/FinancePage.kt`)
- Size: S. Add a Finance row to the native Clients menu on iOS and to `ReturningMenu.kt` on Android, gated on `allowedSections`.

### Finance books (Xero/books connection) setup
- Web: `admin/src/components/features/apps/AppFinanceBooks*.tsx`, `facades/apps/finance-books-hooks.ts`; reached from connected apps. Declaration, source, proposals, configure and retire.
- iOS / Android: no native call to `books/connections`; only reachable as `AdminItem`s drawn by `NativeAdminPage` from `admin/src/pages/admin/native-admin/AppBooks.tsx` (iOS `NativeAdminPage.swift:46`). `FinanceBooks.swift` / `FinanceBooks.kt` are entity permissions, not books.
- Kind: page-fed
- API: `/api/v1/finance/books/connections/{id}` GET, prepare, PUT configure, retire, proposals
- Size: M

### Customer billing pages `/admin/billing`, `/admin/billing/cycles`, `/admin/billing/invoices`
- Web: `admin/src/pages/admin/native-admin/Billing.tsx` (not in my file list; other areas own the files).
- iOS / Android: drawn from page-published `adminScreen`; native code calls `billing-platform` only for the inbox funding request (`ios/ClientsInboxRecovery.swift:63`). Addresses in `packages/screen-bar/src/admin.ts` lines 18, 78-79, 332-336, 485.
- Kind: page-fed
- API: UOA billing via the platform billing routes (see Billing.tsx)
- Size: L. Not Finance, but kept separate from `/admin/usage` per AGENTS rule zero.

### Unknown or aliased Finance addresses have no presenter
- Web: `/finance/live/cash/preferences` redirects to settings reporting and `/finance/live/*` shows "page missing" (`pages/FinancePage.tsx`).
- iOS / Android: `packages/screen-bar/src/finance.ts` (`nativeFinanceSection`) does not accept the alias; an old link would be handed back.
- Kind: hands-back
- Size: S

### Bank consent return (UNSURE)
- Return URL `<appUrl>/admin/finance?bankReturn=<id>` (`api/src/services/finance-bank/service.ts:82`); native auto-finishes on `bankReturn` (`ios/Finance/BankConnections.swift`, `android/.../BankConnections.kt:92`) and has a manual Check button. The universal link is covered (`app-aasa.json`, `hosted-links.js`). If the OS opens the redirect in a browser instead of the app, the web page would finish it. I could not test this.
- Kind: UNSURE. Size: S.

## Checked and complete
Admission and terms gate; Finance menu; help sheet; cash book commands (accounts, entries, transfers, templates, receipts, schedules, preferences); bank consent, import, matching, statements; receipts (camera, scan, original PDF/image preview); payroll (people, runs, terms, payments, time, imports with source download and undo, payslip email-code verification, working-papers CSV/ZIP); ledger statements, posting, sources, close; compliance; issuer and appearance (server-rendered sample PDF); drafts, invoices, credits, settlements; downloads and JSON exports; payables; entities.
Web-only, not needed: Site Agent guide (`useFinancePageGuide.ts`, `assistant-reply.ts`), router glue, CSS.
