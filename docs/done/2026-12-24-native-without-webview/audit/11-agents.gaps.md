# 11-agents gaps

Shared fact for every "page-fed" entry below: every agent, trigger, store, template, skill, site-agent and portrait screen reachable from Admin is drawn by `NativeAdminPage` (iOS `mobile/modules/nessie-chat/ios/NativeAdminPage.swift:21,50`; Android `.../works/nessie/chat/admin/NativeAdminPage.kt:26,111,133`). Swift/Kotlin only render the `AdminSnapshot` published by the hidden React page and send `admin` commands back (`action("admin", ...)` / `session.emit("admin", ...)`). The controllers are in `admin/src/pages/admin/native-admin/`. They reuse the web hooks, so action parity with the web screens is close (I compared controller item ids and translation keys with the web components for the agent page, list, create, to-dos, triggers, store browse, skills and templates and saw no dropped action beyond items 6 to 9; I did not diff every field of every form, so treat parity as likely, not proven). The whole set stops when the WebView goes.

### 1. Agent page, all tabs, creation and Designer assistant (page-fed)
- Web: `admin/src/components/features/agents/page/AgentPage.tsx:99` (tabs About, Skills, To-dos, Sub-agents, Triggers, Advanced, plus Documents, Memories, Access, Activity); `NewAgentFlow.tsx`; `designer/*`. Reached from Admin > Agents, conversation agent sheet "Open agent page", Clients accounts access.
- iOS: `ConversationAgentSheets.swift:124`, `ChannelInfoPeopleAgents.swift:373` and `ClientsAccountsAccess.swift:97,135` all `navigate("/admin/agents/...")`, which lands on `NativeAdminPage` (`NativeAdminPage.swift:21`). / Android: `conversation/ConversationAgents.kt:76,83`, `accounts/AccountsAccess.kt:90,116` open the same page (`admin/NativeAdminPage.kt:26`).
- Kind: page-fed
- Controllers: `AgentDetail.tsx`, `AgentAbout.tsx`, `AgentFields.tsx` (name, role, instructions, manner, model levels, per-model list, reselect, thinking, voice), `AgentAccess.tsx`, `AgentActivity.tsx`, `AgentAdvanced.tsx`, `AgentKnowledge.tsx`, `AgentMemories.tsx`, `AgentSkills.tsx`, `AgentSchedule.tsx`, `AgentHelpers.tsx`, `AgentHelperJob.tsx`, `AgentTodos.tsx`, `TodoDetail.tsx`, `TodoEditor.tsx`, `AgentMailbox.tsx`, `AgentEmail.tsx`, `AgentBrowser.tsx`, `AgentLocalModel.tsx`, `AgentAssistant.tsx`, `NewAgent.tsx`, `AgentPublish.tsx`, `AgentHistory.tsx`, `AgentExchange.tsx`.
- API: native would call `/api/v1/agents`, `/api/v1/agents/:id` (PATCH/DELETE), `/agents/:id/documents`, `/deletion-documents`, `/specialists`, `/agents/todos/*`, `/api/v1/workflows/agents/:id/triggers`, `/api/v1/agents/:id/availability`, plus the Designer assistant stream (not found as a REST path; run through the page assistant). Only `/availability`, `/clone`, `/bindings`, `/conversations`, `/agent-cards`, `/runs/*`, `/todos/:id`, `/specialists` are called natively today.
- Size: L (many screens; the Designer assistant that proposes edits is the hard part)

### 2. Agent triggers: create/edit of every kind, detail, history, secrets (page-fed)
- Web: `components/features/triggers/*`, `AgentTriggerPanel.tsx`; Admin > Automations > Triggers and the agent's Triggers tab.
- iOS: `ConversationTriggerPanel.swift:49,180-189` and Android `conversation/ConversationTriggers.kt:129-170` only list live and completed triggers and Run now / Pause / Resume; creating, editing, deleting, webhook URL and secret, Sentry routes, ticket/document/event/email settings and consent all `navigate("/admin/automations/triggers/:id")` into `NativeAdminPage`.
- Kind: page-fed
- Controllers: `Automations.tsx`, `TriggerDetail.tsx`, `TriggerEditor.tsx`, `TriggerSheet.tsx`, `TriggerSchedule.ts`, `TriggerWebhook.tsx`, `TriggerSentry.tsx`, `TriggerTicket.tsx`, `TriggerDocument.tsx`, `TriggerEvent.tsx`, `TriggerEmail.tsx`, `TriggerPermissions.tsx`, `TriggerHistory.tsx`. The webhook secret reveal is native (iOS `AdminKeyReveal.swift:219`, Android `admin/AdminKeyReveal.kt:221`) but only appears when the page publishes the item.
- API: `/api/v1/workflows/triggers` (+ `/:id`, `/fire`, `/pause`, `/resume`, `/webhook-secret`), `/api/v1/workflows/agents/:id/triggers`, `/triggers/done`; per-kind config fields in the trigger body. Per-kind validation rules (`trigger-refusals.ts`, `trigger-save-refusal.ts`) live in web code.
- Size: L

### 3. Agent store, publishing, review queue, installs (page-fed)
- Web: `components/features/agent-store/**`; Admin > Agents > Agent store; "Add" on a store card; listing page tabs About/Inside/Checks/Versions/Manage.
- iOS/Android: `NativeAdminPage` only (no store code in either app besides the template package uploader `ios/AdminTemplateUpload.swift`, `admin/AdminTemplateUpload.kt:31`).
- Kind: page-fed
- Controllers: `AgentStore.tsx`, `StoreBrowse.tsx`, `StoreListing.tsx`, `StoreInstall.tsx`, `PublishReview.tsx`, `PublishReader.tsx`, `StoreReview.tsx`, `StoreSubmission.tsx`, `AgentPublish.tsx`.
- API: `/api/v1/agents/store/*`the endpoints in  (paths not listed here; UNSURE)`facades/agent-store/fetchers.ts`; publish prepare/affirm/publish; operator review decisions.
- Size: L

### 4. Agent templates (operators) and package download/upload (page-fed)
- Web: `components/features/agent-templates/**`; Admin > Advanced > Agent templates; Advanced > "Download package".
- iOS/Android: `NativeAdminPage`; the template ZIP import has native picking + upload (`AdminTemplateUpload.swift`, `AdminTemplateUpload.kt:31` POST `/api/v1/agents/agent-templates/import`) but is triggered by a page item. Package and documents ZIP downloads go through the WebView download bridge (`NessieChatModule.kt:453`; web side `lib/uploads.ts:138 saveDownloadBlob`).
- Kind: page-fed
- Controllers: `Templates.tsx`, `Template.tsx`, `TemplateMember.tsx`, `TemplateOffer.tsx`, `AgentAdvanced.tsx`.
- API: `/api/v1/agents/agent-templates/*`, `/agents/:id/package`, `/agents/:id/deletion-documents`, knowledge package download.
- Size: M

### 5. Platform skills, site agents and portrait style (page-fed)
- Web: `platform-skills/*`, `site-agents/*`, `agent-portraits/*`; Admin > Advanced > Skills, Admin > Site agents, Personal > Appearance > Portraits.
- iOS/Android: `NativeAdminPage`.
- Kind: page-fed
- Controllers: `PlatformSkills.tsx`, `SkillManagement.tsx`, `SkillDocuments.tsx`; `SiteAgents.tsx`, `SiteAgentEditor.tsx`, `useHostIdentity.ts`; `AppearancePortraits.tsx`, `AgentPortrait.tsx`, `OpsHealth.tsx`.
- Size: M each

### 6. Instruction draft review opens a Docs item with a query the native Docs route refuses (hands-back)
- Web: `admin/src/pages/admin/native-admin/AgentInstructions.ts:57-61` opens `/knowledge-base/spaces/:id/items/:id?versionId=...&draftRevision=...` ("Open draft" before choosing Use draft / Keep published); web equivalent `components/features/agents/page/AgentCoreDrafts.tsx`.
- iOS: `ios/Projects/ProjectsRoute.swift:195-206` allows only `spaceId, pageId, view, sort, folder` for knowledge, so `versionId`/`draftRevision` make `draws()` false and the address falls to the web page. / Android: UNSURE, `projects/ProjectsPage.kt:153` parses path segments; I did not find where it vets query keys.
- Kind: hands-back
- API: `GET /api/v1/knowledge/pages/:id/versions/:versionId` (draft revision) would be needed in the native Docs item viewer.
- Size: S-M

### 7. Trigger and machine-access alert links carry `#machine-access` (hands-back, UNSURE on Android)
- Web: alert links to `/admin/automations/triggers/:id#machine-access` for ticket-trigger machine access.
- iOS: `ChatAlertRoute.swift:30` builds the address with a fragment; `ChatPath.swift:117,213,287` reject any address whose `url.fragment` is not nil, so it is not a native path and the web page shows. / Android: `AlertContent.kt:35` builds the same address; `admin.ts` `nativeAdminPage` rejects `#`; UNSURE whether the opener strips the fragment first.
- Kind: hands-back
- Size: S (drop the fragment and scroll to the section natively)

### 8. In-app Help / Chat / Page assistant rail (site agent) (missing, UNSURE how the native header behaves)
- Web: `components/shared/SiteAgentGlobalRail.tsx`, `providers/SiteAgentProvider.tsx`, `ScreenHeader` assistant action (`docs/navigation/deep-links-and-headers.md:236`). Every screen's Help/Chat button opens a rail; Page mode reads and acts on the web page through `site-agent-page-transport.ts`.
- iOS: no assistant action or rail anywhere in `ios/*.swift` (grep `assistant`, `HelpRail`, `siteAgentRail`: none). / Android: none in `works/nessie/chat/**`. The agent page's own Help and Ask rows are page-fed (`AgentDetail.tsx`) and go with item 1.
- Kind: missing (page mode cannot exist without a DOM)
- API: `facades/site-agents/chat` (not in my file list), `/api/v1/site-agents/*`.
- Size: L (chat/help only: M)

### 9. Built-in agents shelf on the Agent store page (missing doorway)
- Web: `components/features/agent-store/AgentStoreBuiltIn.tsx`, shown under the catalogue.
- iOS/Android: `StoreBrowse.tsx` has no such section (page-fed anyway). The same agents are under Agents > Built-in (`Agents.tsx`).
- Kind: missing (doorway only)
- Size: S

### 10. Android room agents panel: no portraits, no status, no Create agent (parity, independent code)
- Web/iOS: iOS `ChannelInfoPeopleAgents.swift:319`, `ConversationAgentSheets.swift:136`, `ConversationRoomPanels.swift:179` show portrait, status colour/label and a Create agent button.
- Android: `conversation/ConversationAgents.kt:41-47` uses a Bot icon, role and scope only; no status dot, no portrait, no Create agent button (`AccountsAccess.kt:116` is the only Android doorway). Agent availability is read at `ConversationPanels.kt:39`.
- Kind: missing (Android only)
- Size: S

### 11. Agent quick look lacks the ownership line (minor)
- Web: `AgentDetailDrawer.tsx:49` shows "Provided by Nessie" or owner.
- iOS `ConversationAgentSheets.swift:106-130` and Android `ConversationAgents.kt:73-76` omit it.
- Kind: missing; Size: S

### 12. Run "started by" source lookup (UNSURE)
- Web: `facades/runs/useRunStartedBy.ts`, `RunStartedBy.tsx`. Native thinking logs (`ChatThoughtLog.swift:105`, `ConversationActivity.kt:28`) did not show a started-by link; I did not find it. Page-fed copy is in `AgentActivity.tsx`.
- Kind: missing (UNSURE); Size: S

## Checked and complete (independent on both platforms)
- Allowed agents on a Clients account: iOS `ClientsAccountsAccess.swift:80,127`, Android `accounts/AccountsAccess.kt:72`.
- Stop / pause a running agent from the conversation and steer it: iOS `ChatConversation.swift:267,275`, `ChatThoughtLog.swift:85`; Android `conversation/ConversationMessage.kt:169-181`, `ConversationActivity.kt:72`.
- Continue/restart a failed run card: iOS `NativeRunCards.swift:35`, Android `cards/CardActions.kt:52`.
- Agent cards (view and respond): iOS `NativeAgentCard.swift:30,63`, Android `cards/CardAgent.kt:11`.
- Specialist team card and to-do progress card in chat: iOS `NativeListCards.swift:183`, `NativeLiveCards.swift:20`; Android `cards/CardResources.kt:35,41`.
- Add/remove an agent in a room, duplicate an agent: iOS `ChannelInfoPeopleAgents.swift:372-425`, Android `conversation/ConversationAgents.kt:73-100`; personal assistant presence on Android `ConversationAgents.kt:136`.
- Start a conversation with an agent and read recent conversations: iOS `AgentChatHome.swift:56,106`, Android `home/ChannelDirectory.kt:273`.
- Conversation trigger list with Run now / Pause / Resume / completed list: iOS `ConversationTriggerPanel.swift:94,114,180-189`, Android `conversation/ConversationTriggers.kt:50,129-170`.
- Local-model availability sentence: iOS `ConversationAgentSheets.swift:106`, Android `conversation/ConversationPanels.kt:39`.
- @mention of agents, live /messaging/activity socket: iOS `ChatMentions.swift:13`, `ChatAPI.swift:355`; Android `NessieChatModule.kt:272`.
