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
  // ---- Clients sidebar ----
  // ---- Projects sidebar ----
  // ---- Channels sidebar and search ----
]

const DOORWAY = [
  // ---- Conversation tabs ----
  // ---- Overlays, calls and tool rail ----
  // ---- Message cards ----
  // ---- Message feed ----
  'admin/src/components/features/channels/ChannelMessageFeed.tsx -> admin/src/components/features/channels/DocumentStreamDialog.tsx',
  'admin/src/components/features/channels/useThoughtProcessDialog.tsx -> admin/src/components/features/channels/ThoughtProcessDialog.tsx',
  // ---- Workspace root ----
  'admin/src/components/features/deep-water/ResearchBriefHost.tsx -> admin/src/components/features/deep-water/ResearchBriefDialog.tsx',
  // ---- Composer ----
  'admin/src/components/features/channels/ChannelComposer.tsx -> admin/src/components/features/channels/SecretCaptureDialog.tsx',
]

const withReason = (edges) => new Map(edges.map((edge) => [edge, EXISTING]))

export const ALLOWLIST = { shell: withReason(SHELL), doorway: withReason(DOORWAY) }
