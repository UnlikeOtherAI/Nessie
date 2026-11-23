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
  // ---- Projects sidebar ----
  // ---- Channels sidebar and search ----
]

const DOORWAY = [
  // ---- Conversation tabs ----
  'admin/src/components/features/agents/AgentTriggerPanel.tsx -> admin/src/components/features/triggers/TriggerEditorDialog.tsx',
  // ---- Overlays, calls and tool rail ----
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
