# 03-channels gaps (most important first)

Paths: iOS = mobile/modules/nessie-chat/ios/, Android = mobile/modules/nessie-chat/android/src/main/java/works/nessie/chat/

### Announcement confirmation (acknowledge / seen / remind / status)
- Web: admin/src/components/features/channels/AnnouncementConfirmationControl.tsx (inside every message with requiresConfirmation).
- iOS: card shows "Open conversation" (NativeCardSupport.swift:9-45, ChatCards.swift:43) -> present-message to web. Android: ConversationMessage.kt:97-110 emits present-message.
- Kind: hands-back. API: GET /api/v1/messaging/messages/:id/confirmation, /confirmation-status, POST .../seen, .../acknowledge, remind. Size: M.

### Agent cloud-browser tool (rail, dock, PiP, take control, "Open computer" hand-off)
- Web: tool-rail/ChatToolDock.tsx, ChatBrowserPip.tsx; route /channels/:id/tools/browser.
- iOS: NativeAgentCard.swift:137/146, ChannelInfoView.swift:612 open the web route. Android: cards/CardAgent.kt:162/171, ConversationBrowser.kt:79.
- Kind: hands-back (route not native). API: GET /api/v1/messaging/threads/:id/browser-sessions. Size: L.

### Presented dashboards (/channels/:c/threads/:t/dashboards/:id) and iOS DashboardWidgets card
- iOS: NativeLiveCards.swift:188 web-only route; NativeDisplayCards.swift:43 widgets card is an "Open in web" doorway. Android: CardResources.kt:56 same route hands back; CardDisplay.kt:14-95 draws widgets.
- Kind: hands-back. Size: M.

### Restricted-message disclosure share (one reply / standing rule)
- Web: RestrictedMessageCard.tsx. iOS ChatCards.swift:59 and Android ConversationMessage.kt:97 only offer "Open conversation".
- Kind: hands-back. Size: M.

### Conversation tab set is page-fed (Tickets/Triggers) + iOS Tickets and email-trigger setup hosted on web
- Web: channel-tabs.ts, ChannelPanelHost.tsx, NativeChannelPanel.tsx, ChannelActionButton.tsx publish `sections` through the grant (iOS ChatAPI.swift:97-116; ConversationChrome.swift:76-90; Android DirectConversation.kt:55-70, ConversationPage.kt:165-200).
- Without the page, Tickets vanishes and Triggers shows only to managers. iOS Tickets tab -> web ?tab=tickets (ConversationRules.swift:107-117); both platforms email-trigger setup -> present-web ?tab=triggers (ConversationTriggers.kt:90). Android has native tickets (ConversationPage.kt:283).
- Kind: page-fed + hands-back. Size: M.

### Out-of-credits recovery notice
- Web: ChannelMessageBody.tsx BillingRecoveryNotice. iOS hands back (ChatCards.swift:59); Android text only (ConversationFailures.kt:37). Kind: hands-back/missing. Size: S.

### Computers access/promotion review with #confirmationToken
- iOS NativeAgentCard.swift reviewPath -> /admin/computers?accessChange=...#confirmationToken=; Android CardAgent.kt:97-108. Address has `#` so isComposePage/nativeAdminPage refuse it; target page is page-fed. Kind: hands-back. Size: M.

### Kelpie presentation handshake
- Web: useNativeKelpiePresentation.ts polls /api/v1/integrations/kelpie/presentations and calls native requestConnectNativeKelpie. Native only emits browser-thread (iOS ChatPage.swift:388/394, Android ConversationPage.kt:109). Kind: page-fed. Size: S-M.

### /settings/* links from chat
- /settings/accounts?tab=browsers (ChatBrowserSheet.swift manage(), ConversationBrowser.kt:79), /settings/google (NativeRunCards.swift:106), /settings/accounts (NativeDisplayCards.swift:170, CardDisplay.kt:55), /settings/status (AccountPage.kt:103). Native admin has /admin/personal/* but those are page-fed. Kind: hands-back. Size: S.

### Nessie Support report card (card.supportReport)
- Web: NessieSupportReportCard.tsx (client-side "yes" step). iOS NativeAgentCardModel.swift and Android CardAgent.kt have no support type; generic card cannot do the step. Kind: missing. Size: S.

### Gmail "stop asking" and advertising approval terms
- Web: ApprovalGate.tsx:405-470, facades/approvals/gate-hooks.ts (POST /api/v1/comms/gmail/send-grants/from-approval). Missing on both. Kind: missing. Size: S.

### Thought process fidelity and steering notices
- Web: ThoughtProcessTimeline.tsx, ThoughtPersonRow.tsx, ThoughtProcessComposer.tsx, steering-reach.ts, useFeedSteering.tsx. Native: plain text blocks + steer (ChatThoughtLog.swift:7, ConversationActivity.kt:46/66). Missing screenshots, person rows/jump, steer outcome and reach notices, secrets/oversize on steer. Kind: missing. Size: M.

### Investigation question on search results/charts and search paging
- Missing on both (web EvidenceQuestion). Kind: missing. Size: M.

### iOS private-channel access request
- Web PrivateChannelAccess.tsx POST /api/v1/messaging/channels/:id/access-requests. Android ConversationOrganisation.kt:65 has it; iOS lists locked rooms without door (ChannelsHome.swift:451). Kind: missing (iOS). Size: S.

### Agent-to-agent exchange rows in DM conversation list
- Web: conversation-sources.ts, ongoing-window.ts. iOS AgentConversationList.swift and Android ChannelDirectory.kt:231 omit them (Android also lacks Ongoing header). Reachable only via page-fed /admin/agents/:id/communications. Kind: missing. Size: M.

### Workflow preview diagram, ticket list filter/sort/shortlist, reactor names, Android unknown-part drop
- WorkflowPreviewCard: iOS NativeLiveCards.swift:224 no diagram, opens /admin/automations?tab=workflows. task-list-comparison.ts: no filter/sort/shortlist. ReactionPills: counts only. Android silently drops unknown card components (iOS shows Open conversation). Kind: missing. Size: S each.

### Message "Copy link" yields web URL from page grant
- iOS ChatAPI.messageLink; Android MessageLink.kt. Kind: page-fed. Size: S.

### Admin-hosted chat readers (page-fed via /admin snapshots)
- DesignerChat, SupervisedConversations(Page/Reader), SafeguardingConversation, TriggerReportConversation, PersonalChatgptSection, StatusEmojiPicker, useFirstAgentConversation: all draw from AdminSnapshot (NativeAdminPage.swift:46, admin/NativeAdminPage.kt:26). Covered by admin-area audits.

### Site-agent chat (SiteAgentChat, host controller, facades/site-agents)
- UNSURE: no native consumer found; need to confirm whether it is a mobile feature.

### iOS fallbacks to web: Mail doorway, task without project
- NativeDisplayCards.swift:205/356, NativeListCards.swift:72. Android error paths "Open in web": CardApproval.kt:142/181, ApprovalTicket.kt:102. Kind: hands-back. Size: S.

Not web features either: slash commands, scheduled send in channel composer, pinned messages.

## Checked and complete (INDEPENDENT on both)
- Message actions: copy, link, unread, react, reply, edit, delete.
- Composer: attachments, mentions, emoji, dictation, voice note, goal, research, run-on-computer, secret stop, audience prompt, drafts, send reconciliation, send-as-file, requires-confirmation toggle, also-send-to-channel.
- Details: general, people, agents, notifications, responses, automations, webhooks, archive/delete, reminders; move updates; rename; reply threads; channel calls.
- Cards: waiting-on-you, goal controls, app setup, approvals (tool/mail/DeepCRM/outreach/record/ticket), agent card blocks, outbox/table/outcome/progress/specialists/tickets.
- Agent DM home and conversation list, Kelpie device chooser, T3 session conversation + approvals, threads/unread inbox, new message/channel creation.
