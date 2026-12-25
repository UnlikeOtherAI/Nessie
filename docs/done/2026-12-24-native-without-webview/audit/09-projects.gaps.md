# 09-projects gaps (most important first)

Paths: iOS = `mobile/modules/nessie-chat/ios/Projects/` (IP), Android = `mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/projects/` (AP). Both platforms are INDEPENDENT for Projects (Swift `api.get`, Kotlin `session.projRows`): none of the Projects screens depend on the WebView. The gaps are things the native screens do not do, and the page-fed screens listed at the end.

### Batch jobs (task sets): list, create, detail, items, pause/resume/cancel
- Web: `admin/src/pages/TaskSetsPage.tsx`, `TaskSetCreatePage.tsx`, `TaskSetDetailPage.tsx`, `components/features/task-sets/*`, reached from Automations → Batch jobs tab, a document's "run as batch" link, and a chat link (`admin/src/navigation/task-sets.ts`).
- iOS: `NativeAdminPage.swift:11` draws `api.adminScreen`, which the hidden WebView publishes from `admin/src/pages/admin/native-admin/Batch.tsx`, `BatchForm.tsx`, `BatchItem.tsx`, `NewBatch.tsx`. Android: `admin/NativeAdminPage.kt:26` does the same. No Swift or Kotlin code calls `/api/v1/tasks/task-sets`.
- Kind: page-fed
- API: `GET/POST /api/v1/tasks/task-sets`, `GET/PATCH /api/v1/tasks/task-sets/:id`, `POST …/:id/actions`, `GET/POST …/:id/items`, `PATCH …/:id/items/:itemId`, `GET …/task-sets/processors` (`admin/src/facades/task-sets/hooks.ts:18-81`)
- Size: L (list, create form with processor/source/output/receiver, detail polling, item editor, actions)

### Trigger editor for ticket-driven agent work (ticket_changed, board issue arrived, weekly projection)
- Web: `components/features/triggers/TicketTriggerFields.tsx`, `ticket-trigger-form.ts`, `BoardResearchFields.tsx`, `BoardIssueSourceFact.tsx`, `TriggerTypePicker.tsx`, `internal-event-forms/BoardIssueArrivedForm.tsx`, `facades/triggers/weekly-projection.ts`; reached from `/admin/automations/triggers/:id`.
- iOS/Android: same NativeAdminPage published screens (`native-admin/TriggerTicket.tsx`, `TriggerEvent.tsx`, `TriggerDetail.tsx`, `TriggerEditor.tsx`, `TriggerPermissions.tsx`). Not independent. (Chat has its own small trigger panel, `ConversationTriggerPanel.swift`, outside this area.)
- Kind: page-fed
- API: `GET/PATCH /api/v1/workflows/triggers/...`, `GET /api/v1/workflows/agents/:id/weekly-projections` (`facades/triggers/weekly-projection.ts`)
- Size: L

### Guests and project-tool accounts and project tab shortcut (all under native-admin)
- Web: `facades/users/project-guests.ts`, `components/features/settings/GuestProjectPicker.tsx`, `pages/settings/connections/ProjectToolConnections.tsx`, `TicketsAccountControls.tsx`, `pages/settings/appearance/ProjectShortcutDialog.tsx`, `facades/board-sources/hooks.ts` (connections half).
- iOS/Android: all drawn from WebView-published items (`native-admin/PeopleGuests.tsx`, `AccountConnections.tsx`, `Integration.tsx`, `PersonalAccounts.tsx`, `Appearance.tsx`). The project's own People screen has no guest action (`IP/ProjectSettingsPage.swift:155`).
- Kind: page-fed
- API: `/api/v1/identity/team/guest-invitations`, `/team/guests`, `/team/guests/:id/projects` (`facades/users/project-guests.ts:18-39`); `/api/v1/tasks/board-sources/connections*` (`facades/board-sources/hooks.ts:56-158`)
- Size: M each

### Project tab pictures in the native tab bar
- Web: `admin/src/bridges/NativeProjectShortcuts.tsx`, `lib/project-icon.ts`; the native bar shows a project's uploaded picture or emoji.
- iOS/Android: `mobile/src/lib/project-shortcuts.ts:18` only accepts PNG bytes that the WebView renders and posts as `nessie:project-shortcuts` (`NativeProjectShortcuts.tsx:53`). With no page there is no picture. Native Projects lists never draw `avatarAttachmentId` (`IP/ProjectsMenuPage.swift:146`). UNSURE: where the `project:<id>` tab list itself comes from without the page (built from web `useSectionFeatures`).
- Kind: page-fed
- API: project avatar attachment via `GET /api/attachments/:id` (see `useAuthedObjectUrl`); `GET /api/v1/tasks/projects`
- Size: S

### Ticket detail: fields a person edits on a ticket
- Web: `components/features/projects/kanban/TaskDialog.tsx`, `TaskDialogMeta.tsx`, `TaskFieldsSection.tsx`, `TaskFieldControl.tsx`, `TaskLabelsField.tsx`, `TaskTypeField.tsx`, `TaskEpicField.tsx`, `TaskEpicChildrenSection.tsx`, `TaskEvalsSection.tsx`, `TaskAttachmentsSection.tsx`, `TaskDialogActions.tsx`. Reached by tapping any card, `?task=`, chat ticket rows.
- iOS: `IP/ProjectTicketSheet.swift:5` edits title, description (plain text), column, priority, story points, plus dependencies, checklist add/tick, comment post, first 15 activity rows. Android: `AP/ProjectTicketSheet.kt:16` identical set. Missing on both: assignee (`AssigneePicker`), type, labels, deadline, epic/parent, sprint, custom field values, attachments (upload, remove with reason), evals and eval links, archive/unarchive/restore, comment edit/delete and comment files, checklist edit/remove/reorder, activity beyond 15, live refresh when a colleague edits. Assignee/type/labels/deadline/images exist only in the create sheet (`ios/ChatTicketCreateView.swift:48`, `android/home/NewTicket.kt:25`). Both PATCH all fields with no `expectedRevision` (`IP/ProjectTicketSheet.swift:221`, `AP/ProjectTicketSheet.kt:107`).
- Kind: missing
- API: `PATCH /api/v1/tasks/:id` (`admin/src/facades/tasks/hooks.ts:100`), `POST /tasks/:id/assign` (:128), `/tasks/:id/priority` (:188), `GET/PATCH /tasks/:id/evals` (`facades/tasks/evals.ts`), `/tasks/:id/checklist` (`facades/tasks/checklists.ts`), `/tasks/projects/:p/labels` (`facades/task-labels/hooks.ts:41`), `GET/PATCH /tasks/projects/:p/fields`, ticket attachments (`useTaskAttachments`)
- Size: L

### Agent work on a ticket (start work, work chip, goals, live verification, writers)
- Web: `components/features/ticket-work/TicketStart.tsx`, `TicketWorkChip.tsx`, `TicketGoalControls.tsx`, `LiveVerificationPanel.tsx`, `LiveVerificationAuthority.tsx`, `TicketWorkCardDot.tsx`, `ColumnStartsWork.tsx`, `dev/work/TicketWriters.tsx`, `ProjectVerificationSection.tsx`; in the ticket dialog, on board cards, `/dev/work/:id`, Project Settings → Verification.
- iOS: only read-only places: Dev ticket page (`ios/DevTicketPage.swift:6`), started-work chat card (`ios/NativeDisplayCards.swift:294`), work-thread notices (`ios/ChatTicketWorkNotice.swift:7`). Android same (`android/dev/DevTicket.kt:8`, `cards/CardResources.kt:43`, `conversation/ConversationPage.kt:270`). No start-work button, reminders, goal activate, live verification panel or setting, card work dots, or "this column starts work" notice. The Dev ticket page also lacks the builds/revision-coverage block and the workflow designer link.
- Kind: missing
- API: `POST /tasks/:id/work/start/:triggerId` and `…/confirmation`, `DELETE /tasks/:id/work/reminders/:id`, `GET /tasks/projects/:p/boards/:b/ticket-work` (`facades/ticket-work/hooks.ts:39-85`), `POST /tasks/goals/ticket_work/:id/activate`, `GET/POST /tasks/:id/live-verification`, `…/projects/:p/live-verification`
- Size: M

### Board: drag, ordering, epics, list/compact views, filters
- Web: `kanban/KanbanBoard.tsx`, `KanbanCard.tsx`, `useKanbanDrag.ts`, `KanbanEpicGroup.tsx`, `BoardListView.tsx`, `BoardAssigneeFilter.tsx`, `board-type-filter.ts`, `board-view.ts`, `pages/project/useBoardChrome.ts`; reached on `/projects/:id/board` with `?view= ?assignee= ?type= ?archived=`.
- iOS: `IP/ProjectBoardPage.swift:6` shows chips per column, a search box, rows with title/key/assignee/type/priority, a long-press "move to column" (`:194`, position always 0) and a FAB. Android: `AP/ProjectOverviewAndBoard.kt:159` same without the long-press move, and it reads only `columnId` (iOS also reads `boardPlacement.columnId`, `:174`). Both accept `view`, `assignee`, `type`, `archived` in the address (`IP/ProjectsRoute.swift:185`, `packages/screen-bar/src/projects.ts` ALLOWED_QUERY_KEYS) and ignore them, so a link made on the web opens unfiltered. No epics, labels or custom-field chips on cards, no deadline, no agent-work dot, no external key, no Archived column, no card reordering, no connected-board move rules.
- Kind: missing (and ignored-query)
- API: `GET /tasks/projects/:p/boards/:b/tasks` (already used), `POST /tasks/:id/move` with `position`, `POST /tasks/:id/group`, `/tasks/:id/epic-column-order` (`facades/tasks/grouping-hooks.ts`)
- Size: L

### Board settings: columns, labels, types, watchers, sharing, sources
- Web: `pages/project/BoardSettingsPage.tsx` (tabs), `settings/BoardColumnsEditor.tsx`, `LabelsSettingsSection.tsx`, `TypesSettingsSection.tsx`, `TaskTypeRow.tsx`, `TaskTypeIconPicker.tsx`, `DeleteTaskTypeDialog.tsx`, `BoardWatchersEditor.tsx`, `BoardSharingSection.tsx`, `BoardRemovalSection.tsx`, `ArchivedBoardSection.tsx`, `BoardIconField.tsx`.
- iOS: `IP/ProjectBoardSettingsPage.swift:5` — General (rename), Columns (list + add), Labels (list + add), Types (list), Watchers (list). Android `AP/ProjectBoardSettings.kt:20` same. Missing: rename/reorder/category/delete a column, label colour/rename/delete/merge, create/rename/delete types, watcher add/remove, board icon, archive/delete/restore a board, sharing tab, sources tab. `?tab=sharing` and `?tab=sources` pass the route check and draw the General tab (`ProjectBoardSettingsPage.swift:47-52`).
- Kind: missing
- API: `PATCH/DELETE …/boards/:b/columns/:id` (`facades/boards/hooks.ts:99,117`), `POST …/boards/:b/remove` (:75), `PUT …/boards/:b/watchers` (:142), `GET/PUT …/boards/:b/sharing` (`facades/boards/sharing.ts:39`), labels/types under `…/boards/:b/labels|types`
- Size: L

### Connected sources for a board (Jira, Linear, Trello, GitHub)
- Web: `pages/project/settings/SourcesSettingsSection.tsx`, `ConnectSourceDialog.tsx`, `SourceMappingPanel.tsx`, `CredentialFormFields.tsx`, `LinearBoardSetupSection.tsx`, `LinearBoardDestinationFields.tsx`, `linear-board-draft.ts`, `facades/board-sources/{health,linear-boards}.ts`, `useProjectBoardSourceMenu.ts`, `ExternalKeyPill.tsx`, `RemotePersonPill.tsx`, `apps/AppBoardSourceAction.tsx`; reached from board settings Sources tab, Configure menu, Apps.
- iOS/Android: nothing connects, maps, syncs or shows health; mirrored cards show no upstream key or remote person. `?connect=` and `?source=` are accepted by the table and ignored.
- Kind: missing
- API: `/api/v1/tasks/board-sources/connections*`, `/tasks/projects/:p/sources*` (`facades/board-sources/hooks.ts:72-204`), `/tasks/projects/:p/sources/:s/linear-boards` (`linear-boards.ts`)
- Size: L

### Project settings: people, picture, computers, verification, sources, shortcut, quality
- Web: `pages/project/ProjectSettingsPage.tsx` with `ProjectPeopleSection.tsx`, `ProjectPictureField.tsx`, `ProjectComputersSection.tsx`, `ProjectVerificationSection.tsx`, `ProjectQualityReadinessSetting.tsx`, `ProjectShortcutSetting.tsx`, `ProjectBoardsSection.tsx`.
- iOS `IP/ProjectSettingsPage.swift:5`: General (name, abbreviation with refusals, description, visibility, archive/restore, delete), People (read-only list), Boards (list, create by name), Fields (read-only list). Android `AP/ProjectSettings.kt:19` same. Missing: add/remove member and guest invite, project emoji/photo, Computers, Verification, Sources, quality-notice toggle, personal tab shortcut, custom field create/edit, active/archived board switch. `?section=computers|verification|sources`, `?create=`, `?source=`, `?connect=` pass the route check and draw General.
- Kind: missing
- API: `POST/DELETE /tasks/projects/:id/members` (`facades/projects/hooks.ts:162,172`), `PATCH /tasks/projects/:id` (:143), `PUT /tasks/projects/:id/quality-readiness`, `/tasks/projects/:id/live-verification`
- Size: L

### DeepTest: verify identity, sign agreement, ask signer, new security project, members, review tabs, evidence
- Web: `pages/DevDeepTestPage.tsx`, `pages/SecurityProjectPage.tsx`, `components/features/deep-test/*` (Welcome, AccessSteps, AgreementPage, AskToSignDialog, NewSecurityProjectDialog, SecurityProjectMembersDialog, SecurityReviewPage tabs Checked/Reviews, ReviewCoverage, ReviewProgress, FindingPage evidence, CodeExcerptView, DeepTestHelpRail, example report `/dev/deeptest/example`).
- iOS `ios/DevDeepTest.swift:7` and `IP/ProjectSharedAndSecurityPages.swift:107,197`: access summary, read-only agreement text, project list with ticket links, findings list, start review, finding title/summary/fix, open remediation ticket. Android `android/dev/DevDeepTest.kt` and `AP/ProjectSharedAndSecurity.kt:129,232` same. The Access button (`DevDeepTest.swift:89`, `DevDeepTest.kt:73`) opens `/dev/deeptest?access=identity`, which `nativeDevQueryAllowed` refuses (`packages/screen-bar/src/dev.ts`, deepTest allows no query), so the web page shows. Nobody can verify identity (Stripe redirect), sign, or create a security project from the app. Android's Projects menu has no Security group at all (`AP/ProjectsMenuAndDirectory.kt:9`, no deeptest read), so security projects have no native doorway there; iOS lists them (`IP/ProjectsMenuPage.swift:166`).
- Kind: hands-back (identity/sign/create/example), missing (the rest)
- API: `POST /integrations/deeptest/kyc/start|refresh`, `agreement/sign|ask`, `POST /projects`, `/projects/:id/members` (`facades/deeptest/hooks.ts:89-191`)
- Size: L

### Projects menu: star/unstar, Starred and Security groups on Android, per-project badges
- Web: `layouts/admin-shell/ProjectsSidebarNav.tsx`, `projects-menu/buildProjectsMenuModel.tsx` (star toggle, work-waiting and knowledge-waiting badges, boards under a project).
- iOS `IP/ProjectsMenuPage.swift:7`: read-only Starred group, no toggle (`messaging/favorites` only read, `:165`), no badges. Android `AP/ProjectsMenuAndDirectory.kt:9`: no Starred, no Security group, no toggle, no badges.
- Kind: missing
- API: `PUT/DELETE /api/v1/messaging/favorites/project/:id` (used for channels in `ios/ChannelsHomeStore.swift:302`), `GET /integrations/deeptest/projects`
- Size: S

### Board access: share a board to other teams; edit a received ticket
- Web: `pages/project/settings/BoardSharingSection.tsx`, `facades/boards/sharing.ts`, `pages/project/SharedBoardPage.tsx` (edit dialog with version check).
- iOS `IP/ProjectSharedAndSecurityPages.swift:5` and Android `AP/ProjectSharedAndSecurity.kt:8`: list and create a ticket on a received board; rows have no action so a received ticket cannot be opened or edited; `?task=` is accepted and ignored. Granting access to another team: absent.
- Kind: missing
- API: `GET/PUT /tasks/projects/:p/boards/:b/sharing`, `PATCH /tasks/shared-boards/:id/tasks/:taskId` (`facades/boards/sharing.ts:39,78`)
- Size: M

### Chat ticket list card: priority control and "explain/send reference" actions
- Web: `components/features/channels/TicketPriorityControl.tsx`, `TicketReferenceAction.tsx`, used by `TaskListPresentation.tsx:112`.
- iOS `ios/NativeListCards.swift:25` and Android `android/cards/CardResources.kt:23`: a read-only list; tapping goes to the board, and iOS calls `openInWeb` for a ticket without a project (`NativeListCards.swift:72`).
- Kind: missing (one hands-back path)
- API: `POST /tasks/:id/priority` with `expectedRevision` (`facades/tasks/hooks.ts:188`)
- Size: S

### Backlog: sprint goal/dates, rename, inline points, create ticket into sprint
- Web: `pages/project/ProjectBacklogTab.tsx`, `facades/iterations/hooks.ts` (PATCH name/goal/startDate).
- iOS `IP/ProjectBacklogPage.swift:5`, Android `AP/ProjectBacklogAndInsights.kt:14`: create by name only, start, complete, delete, move; no edit, no add-ticket-to-sprint, points editable only in the ticket sheet. `?board=` ignored.
- Kind: missing
- API: `PATCH /tasks/iterations/:id`, `POST /tasks/projects/:p/iterations` with goal/startDate, `PATCH /tasks/:id` storyPoints
- Size: S

### Project overview: where the work is, quality readiness, pulse, pressure, corrections
- Web: `ProjectWorkSection.tsx`, `ProjectQualityReadinessSection.tsx`, `ProjectOperationalSignalsSection.tsx` (pulse, pressure, corrections), `ProjectNavigationTiles.tsx`.
- iOS `IP/ProjectOverviewPage.swift:5`, Android `AP/ProjectOverviewAndBoard.kt:16`: stat tiles, kickoff card, needs-action list, boards, dashboards, section links. The other signal sections and per-check dismiss are not drawn.
- Kind: missing
- API: `GET /tasks/projects/:id/quality-readiness` (already read), `PUT` with `dismissCheckId` or `hidden`, `/tasks/projects/:id/corrections/:id` (`facades/projects/quality-readiness.ts`)
- Size: M

### Clear project attention when a board or docs page is opened
- Web: `facades/alerts/clear-project-attention.ts` posts `messaging/alerts/read` with a surface `{kind, projectId}`.
- iOS/Android: board and docs pages never send it (grep `task_assigned`/`surface` in Projects code: none), so a project's assigned-work or knowledge badge stays until the alert list clears it.
- Kind: missing
- API: `POST /api/v1/messaging/alerts/read` (`ios/ChatAlertsView.swift:94` uses the ids form)
- Size: S

### Checklist and comment depth
- Web: `TaskChecklistTab.tsx`, `TaskChecklistStep.tsx`, `TaskCommentRow.tsx`, `TaskCommentComposer.tsx`, `TaskActivityTab.tsx`, `facades/tasks/activity-realtime.ts`, `history.ts`.
- iOS `IP/ProjectTicketSheet.swift:111,134,160` and Android `AP/ProjectTicketSheet.kt:243,309,215`: tick/add a step, post text, read 15 activity rows once.
- Kind: missing
- API: `POST/PATCH /tasks/:id/checklist` (`facades/tasks/checklists.ts:14,24`), `GET /tasks/:id/activity?cursor` (`facades/tasks/history.ts`)
- Size: M

### Board creation options and board icon
- Web: `kanban/BoardCreateDialog.tsx`, `BoardIconField.tsx`, `shared/BoardIcon.tsx`.
- iOS `IP/ProjectSettingsPage.swift:272`, Android `AP/ProjectSettings.kt:263`: name only; no icon, no copy columns from another board.
- Kind: missing
- API: `POST /tasks/projects/:p/boards` (`facades/boards/hooks.ts:50`)
- Size: S

## Checked and complete (INDEPENDENT on both)
- Projects menu list, archived group, create project (name, visibility): `IP/ProjectsMenuPage.swift:183`, `AP/ProjectsMenuAndDirectory.kt:108` (Starred/Security only on iOS, see above)
- Projects directory with paging and received boards: `IP/ProjectsDirectoryPage.swift:5`, `AP/ProjectsMenuAndDirectory.kt:170` (native also adds a search; the web page has none)
- Project section tabs: `IP/ProjectsShared.swift:73`, `AP/ProjectsPage.kt:97`
- Project kickoff interview card: `IP/ProjectOverviewSignals.swift:7`, `AP/ProjectOverviewSignals.kt:13`
- Needs-action list on the overview: `IP/ProjectOverviewSignals.swift:109`, `AP/ProjectOverviewSignals.kt:97`
- Board switcher, search, column filter, open ticket by `?task=`, create ticket on a board: `IP/ProjectBoardPage.swift:6`, `AP/ProjectOverviewAndBoard.kt:159`
- Ticket dependencies (depends on / waiting for, search, add, remove, refusals): `IP/ProjectTicketDependencies.swift:7`, `AP/ProjectTicketDependencies.kt:23`
- Create a ticket from anywhere (project, board, type, labels, priority, assignee, images): `ios/ChatTicketCreateView.swift:48`, `android/home/NewTicket.kt:25`
- Sprints: create, start, complete, delete, move tickets; insights velocity and burndown: `IP/ProjectBacklogPage.swift:5`, `IP/ProjectInsightsPage.swift:5`, `AP/ProjectBacklogAndInsights.kt:14,277`
- Project settings General (name, abbreviation, description, visibility), archive/restore, delete: `IP/ProjectSettingsPage.swift:96,290,297`, `AP/ProjectSettings.kt:19`
- Security findings read, start review, open remediation ticket: `IP/ProjectSharedAndSecurityPages.swift:107,197`, `AP/ProjectSharedAndSecurity.kt:129,232`
- Received shared board list and create-on-share: `IP/ProjectSharedAndSecurityPages.swift:5`, `AP/ProjectSharedAndSecurity.kt:8`
- Started-work chat card, ticket publication approval card, ticket work-thread notices, Kelpie device picker: `ios/NativeDisplayCards.swift:294`, `ios/NativeApprovalTicket.swift:6`, `ios/ChatTicketWorkNotice.swift:7`, `ios/ChatBrowserSheet.swift:3`; `android/cards/CardResources.kt:43`, `android/cards/ApprovalTicket.kt:41`, `android/conversation/ConversationPage.kt:270`, `android/conversation/ConversationBrowser.kt:8`
- Dev ticket page read-only view (standing, sessions, placement, events): `ios/DevTicketPage.swift:6`, `android/dev/DevTicket.kt:8`
