// Static imports the first-load gate tolerates (scripts/lint-admin-first-load.mjs,
// docs/standards/admin/first-load.md). Every entry was a real edge on the day
// the gate landed, 2026-11-23. Delete a line the moment its import becomes an
// `import()`; never add one. Keep the group headings: they hold neighbouring
// deletions apart, so two branches removing different groups merge cleanly.

const EXISTING = 'Imported statically when the gate landed; the first-load refactor converts it.'

const SHELL = [
  // ---- Router: the landing route ----
  'admin/src/router.tsx -> admin/src/pages/ChannelsPage.tsx',
  // ---- Shell frame: layout, alerts bell, user menu ----
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/agents/AgentDetailDrawer.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/announcements/AnnouncementStrip.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/announcements/NewsNotificationBridge.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/billing/BillingAccessNotice.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/billing/BillingAttentionRefresh.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/browser-cloud/pip/BrowserFloatProvider.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/dashboards/DashboardRealtimeProvider.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/dev/DevSessionNotificationBridge.tsx',
  'admin/src/layouts/AdminShellLayout.tsx -> admin/src/components/features/knowledge/KnowledgeProvider.tsx',
  'admin/src/layouts/admin-shell/AlertsBell.tsx -> admin/src/components/features/billing/BillingAccessNotice.tsx',
  'admin/src/layouts/admin-shell/UserMenuTrigger.tsx -> admin/src/components/features/announcements/NewsContent.tsx',
  // ---- Clients sidebar ----
  'admin/src/layouts/admin-shell/ClientsIntroGate.tsx -> admin/src/components/features/comms/setup/ClientsIntroDialog.tsx',
  'admin/src/layouts/admin-shell/ClientsIntroGate.tsx -> admin/src/components/features/comms/setup/clients-setup-state.ts',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/comms/AddChannelDialog.tsx',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/comms/add-contacts/AddContactsDialog.tsx',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/comms/contacts/ContactListDialogs.tsx',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/comms/sales-stage-text.ts',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/connected-mail/mailbox-problem.ts',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/connected-mail/useOpenMailSettings.ts',
  'admin/src/layouts/admin-shell/CommsSidebarNav.tsx -> admin/src/components/features/finance/native-menu.ts',
  'admin/src/layouts/admin-shell/clients-menu/buildClientsMenuModel.tsx -> admin/src/components/features/comms/CommsProviderMark.tsx',
  'admin/src/layouts/admin-shell/clients-menu/buildClientsMenuModel.tsx -> admin/src/components/features/comms/LifecycleStageMark.tsx',
  'admin/src/layouts/admin-shell/clients-menu/buildClientsMenuModel.tsx -> admin/src/components/features/comms/inbox-criteria.ts',
  'admin/src/layouts/admin-shell/clients-menu/buildClientsMenuModel.tsx -> admin/src/components/features/mailbox/MailProviderMark.tsx',
  'admin/src/layouts/admin-shell/clients-menu/lifecycle-menu.tsx -> admin/src/components/features/comms/LifecycleStageMark.tsx',
  'admin/src/layouts/admin-shell/clients-menu/outbox-menu-group.ts -> admin/src/components/features/comms/outbox/outbox-model.ts',
  'admin/src/layouts/admin-shell/comms-menu.ts -> admin/src/components/features/comms/inbox-criteria.ts',
  'admin/src/layouts/admin-shell/comms-menu.ts -> admin/src/components/features/comms/outreach/outreach-model.ts',
  // ---- Projects sidebar ----
  'admin/src/layouts/admin-shell/ProjectsNavDialogs.tsx -> admin/src/components/features/projects/kanban/BoardCreateDialog.tsx',
  'admin/src/layouts/admin-shell/ProjectsSidebarNav.tsx -> admin/src/components/features/knowledge/finder/project-documents-menu.ts',
  'admin/src/layouts/admin-shell/SidebarDialogs.tsx -> admin/src/components/features/projects/kanban/CreateTicketDialog.tsx',
  'admin/src/layouts/admin-shell/projects-menu/ProjectSectionsBranch.tsx -> admin/src/components/features/knowledge/finder/project-documents-menu.ts',
  'admin/src/layouts/admin-shell/projects-menu/project-section-items.tsx -> admin/src/components/features/projects/board-name-presentation.ts',
  'admin/src/layouts/admin-shell/projects-menu/project-section-items.tsx -> admin/src/components/features/projects/kanban/BoardIcon.tsx',
  'admin/src/layouts/admin-shell/projects-menu/useProjectsMenuExpansion.ts -> admin/src/components/features/knowledge/finder/useDocumentsTreeExpansion.ts',
  // ---- Channels sidebar and search ----
  'admin/src/layouts/admin-shell/TopBarSearch.tsx -> admin/src/components/features/search/HighlightedText.tsx',
  'admin/src/layouts/admin-shell/TopBarSearch.tsx -> admin/src/components/features/search/SearchModeToggle.tsx',
  'admin/src/layouts/admin-shell/TopBarSearch.tsx -> admin/src/components/features/search/SearchResultMarker.tsx',
  'admin/src/layouts/admin-shell/TopBarSearch.tsx -> admin/src/components/features/search/search-result-items.ts',
  'admin/src/layouts/admin-shell/channels-menu/rows.tsx -> admin/src/components/features/agents/AgentAvailability.tsx',
  'admin/src/layouts/admin-shell/channels-menu/rows.tsx -> admin/src/components/features/agents/agent-display-name.ts',
  'admin/src/layouts/admin-shell/channels-menu/rows.tsx -> admin/src/components/features/agents/conversations/SidebarConversationsBranch.tsx',
  'admin/src/layouts/admin-shell/useAgentDmEntry.ts -> admin/src/components/features/agents/conversations/AgentConversationList.tsx',
  'admin/src/layouts/admin-shell/useSidebarDms.ts -> admin/src/components/features/agents/agent-display-name.ts',
]

const DOORWAY = [
  // ---- Conversation tabs ----
  'admin/src/components/features/agents/AgentTriggerPanel.tsx -> admin/src/components/features/triggers/TriggerEditorDialog.tsx',
  // ---- Overlays, calls and tool rail ----
  'admin/src/components/features/browser-cloud/AgentBrowserPanel.tsx -> admin/src/components/features/browser-cloud/ChromeCookieImportDialog.tsx',
  'admin/src/components/features/browser-cloud/BrowserLastState.tsx -> admin/src/components/features/browser-cloud/ChromeCookieImportDialog.tsx',
  'admin/src/components/features/channels/workspace/ChannelOverlays.tsx -> admin/src/components/features/channels/CallerCallDialog.tsx',
  'admin/src/components/features/channels/workspace/ChannelOverlays.tsx -> admin/src/components/features/channels/VoiceCallDialog.tsx',
  'admin/src/components/features/channels/workspace/ChannelOverlays.tsx -> admin/src/components/features/channels/workspace/ChannelInfoDrawers.tsx',
  // ---- Message cards ----
  'admin/src/components/features/billing/BillingRecoveryNotice.tsx -> admin/src/components/features/billing/UoaBillingBuyCreditsDialog.tsx',
  'admin/src/components/features/channels/AgentCardMessage.tsx -> admin/src/components/features/executors/ExecutorReviewDialogs.tsx',
  'admin/src/components/features/channels/MailSurfaceDoorway.tsx -> admin/src/components/features/connected-mail/ConnectedMailComposeDialog.tsx',
  'admin/src/components/features/channels/VoiceCallMessage.tsx -> admin/src/components/features/channels/VoiceTranscriptDialog.tsx',
  // ---- Message feed ----
  'admin/src/components/features/channels/ChannelMessageFeed.tsx -> admin/src/components/features/channels/DocumentStreamDialog.tsx',
  'admin/src/components/features/channels/useThoughtProcessDialog.tsx -> admin/src/components/features/channels/ThoughtProcessDialog.tsx',
  // ---- Workspace root ----
  'admin/src/components/features/channels/TicketDialogOverChat.tsx -> admin/src/components/features/projects/kanban/TaskDialog.tsx',
  'admin/src/components/features/deep-water/ResearchBriefHost.tsx -> admin/src/components/features/deep-water/ResearchBriefDialog.tsx',
  'admin/src/components/features/projects/kanban/TaskAttachmentsSection.tsx -> admin/src/components/features/projects/kanban/RemoveAttachmentDialog.tsx',
  // ---- Composer ----
  'admin/src/components/features/channels/ChannelComposer.tsx -> admin/src/components/features/channels/SecretCaptureDialog.tsx',
]

const withReason = (edges) => new Map(edges.map((edge) => [edge, EXISTING]))

export const ALLOWLIST = { shell: withReason(SHELL), doorway: withReason(DOORWAY) }
