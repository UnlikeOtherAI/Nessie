# 14-admin-rest gaps (most important first)

### /settings/* addresses and the Your-settings menu
- Web: admin/src/pages/settings/* ; reached from the account menu "Your settings", SETTINGS_NAV rows (`/settings/profile|notifications|appearance|status|google|accounts|computers|security`), and alert/sheet links.
- iOS: ChatAlertRoute.swift:18-20, ChatBrowserSheet.swift:118, ChatAccountMenu.swift:140 / Android: AlertContent.kt:27, CalendarPage.kt:226, ConversationBrowser.kt:79, AccountPage.kt:90 build `/settings/accounts?tab=mail|ai|browsers`, `/settings/status`, `/settings/google`, `/settings/security?tab=programs`. packages/screen-bar/src/admin.ts nativeAdminPage requires the `/admin/` prefix, so none are claimed; the web page shows.
- Kind: hands-back
- API: none new; native controllers already serve /admin/personal/* and /admin/security
- Size: M (claim or map /settings/* to /admin/personal/*, also /admin/keys, /admin/personal/keys|usage|security)

### Admin surface is page-fed as a whole
- Web: all of admin/src/pages/admin/*, settings/*, billing, models, usage, security, people, organisation (native-admin controllers).
- iOS: NativeAdminPage.swift:4 / Android: NativeAdminPage.kt:20 only draw JSON published by the hidden web page; menus and the team picker (TeamPickerView.swift:47-90, home/ShellColumns.kt:126-146) too.
- Kind: page-fed
- API: every /api/v1 call behind these controllers
- Size: L

### Billing access hold and reminders
- Web: layouts/AdminShellLayout.tsx:164,430,449 BillingAccessHold; facades/billing/access.ts.
- iOS: none / Android: none; nothing calls /api/v1/billing-platform/billing/access natively, so a paused or past-deadline team gets no explanation or set-up action.
- Kind: missing
- API: GET /api/v1/billing-platform/billing/access (facades/billing/access.ts)
- Size: M

### Team archive receipt (/team-archived)
- Web: pages/TeamArchiveReceiptPage.tsx, lib/team-archive.ts; reached after archiving a team (useTeamDanger.ts).
- iOS/Android: no presenter; archive prepare runs in the hidden page.
- Kind: missing
- API: team archive submit and receipt poll (lib/team-archive.ts)
- Size: M

### Supervisor alert link is broken
- Web: schemas supervision-outcomes.ts:218 uses /admin/people/:u/conversations?conversation=<id>.
- iOS: ChatAlertRoute.swift:12 / Android: AlertContent.kt:23 build /admin/people/<u>/conversations/<t>, which matches neither table nor web router.
- Kind: hands-back (bug)
- API: none
- Size: S

### Supervision notice in conversations
- Web: SupervisionNotice component (conversation view).
- iOS/Android: not found.
- Kind: missing
- API: supervision read (facades/supervision/hooks.ts)
- Size: S

### #machine-access deep links
- Web: overview-rows.ts:56-60 and alert trigger_machine_access link to /admin/automations/triggers/:id#machine-access.
- iOS: ChatAlertRoute.swift ~27 / Android alert equivalent: nativeAdminPage rejects `#`, so it hands back.
- Kind: hands-back
- API: standing-policies (facades/standing-policies/hooks.ts)
- Size: S

### Related panel
- Web: TaskDialog, CrmRecordDetail, PagePreview via facades/related/hooks.ts.
- iOS/Android: no call to /api/v1/messaging/related.
- Kind: missing
- API: /api/v1/messaging/related
- Size: M

### Ticket attachments, comment edit/delete, ticket-level labels/types/fields
- Web: TaskDialog; facades/task-attachments, task-comments, task-labels, task-types, task-fields.
- iOS: Projects/ProjectTicketSheet.swift:184-259 / Android: projects/ProjectTicketSheet.kt:40-355: no attachments, comments create-only; label/type/custom-field assignment UNSURE.
- Kind: missing
- API: task attachment/comment/label endpoints (facades/task-*/hooks.ts)
- Size: M

### Dev model preferences and build detail
- Web: pages/DevModelPreferencesPage.tsx, pages/DevBuildPage.tsx.
- iOS: DevPreferences.swift:105-185, DevMachinesLive.swift:100-140 / Android: dev/DevPreferences.kt, dev/DevMachinesLive.kt:177-192. Missing recovery, conflict, undo, move-down; build revision/artifacts/metrics/Ask Nessie.
- Kind: missing (partial)
- API: dev model preferences and build endpoints
- Size: M

### Billing recovery links for managers
- Web: facades/billing/message-notice.ts, ChannelMessageBody.tsx:109 credit-refusal notice with billing button.
- iOS: ClientsInboxRecovery.swift:57-76 / Android: inbox/InboxSms.kt:36-60 give managers only a mailto support link; ChatAgentFailureNotice.swift:42 text only (tap target UNSURE).
- Kind: missing
- API: /api/v1/billing-platform capability and funding request
- Size: S

### Live refresh of page-fed screens and product usage
- Web: facades/realtime/event-stream.ts; ProductUsagePanel via Profile.tsx. Both run in the hidden page and stop with it.
- Kind: page-fed
- Size: S

### Threads unread filter not remembered
- Web: pages/thread-inbox-filter.ts (localStorage).
- iOS: mail/NativeThreadsInboxView.swift:16 / Android: InboxPages.kt:94; filter exists, not persisted.
- Kind: missing
- Size: S

## Checked and complete (INDEPENDENT both platforms)
- Staff payroll (StaffPayroll.swift / StaffPayroll.kt).
- Dev work, machines, computer session, Builderella, CI (spot-checked, not every filter).
- Account menu availability and status activate/clear.
- Alerts invitation accept.
- Chat credential/secret capture.
- Outcome and goal cards.
- Favourites.
- Calendar availability via scoped settings.
- SMS credit-refusal member request.
