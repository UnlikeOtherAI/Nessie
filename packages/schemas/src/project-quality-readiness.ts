import { z } from 'zod'

export const PROJECT_QUALITY_CHECK_IDS = [
  'bug_tracking',
  'crash_reporting',
  'server_monitoring',
  'analytics_demand',
  'live_verification',
  'development_playbook',
] as const

export type ProjectQualityCheckId = (typeof PROJECT_QUALITY_CHECK_IDS)[number]

export const ProjectQualityCheckIdSchema = z.enum(PROJECT_QUALITY_CHECK_IDS)

export const ProjectQualityCheckStatusSchema = z.enum(['connected', 'missing', 'dismissed'])
export type ProjectQualityCheckStatus = z.infer<typeof ProjectQualityCheckStatusSchema>

export const ProjectQualityCheckItemSchema = z.object({
  id: ProjectQualityCheckIdSchema,
  status: ProjectQualityCheckStatusSchema,
  detectedSources: z.array(z.string().trim().min(1).max(120)).max(12).default([]),
  actionHref: z.string().trim().min(1).max(240),
}).strict()
export type ProjectQualityCheckItem = z.infer<typeof ProjectQualityCheckItemSchema>

export const ProjectDashboardActionItemSchema = z.object({
  id: z.string().min(1).max(120),
  kind: z.enum(['trigger_health', 'waiting_machine', 'approval']),
  tone: z.enum(['stopped', 'attention']),
  title: z.string().trim().min(1).max(200),
  detail: z.string().trim().max(240).optional(),
  href: z.string().trim().min(1).max(240),
}).strict()
export type ProjectDashboardActionItem = z.infer<typeof ProjectDashboardActionItemSchema>

export const ProjectDashboardPulseItemSchema = z.object({
  id: z.string().min(1).max(120),
  kind: z.enum(['coding_session', 'failed_verification', 'awaiting_review']),
  title: z.string().trim().min(1).max(200),
  state: z.string().trim().max(80).optional(),
  model: z.string().trim().max(120).optional(),
  href: z.string().trim().min(1).max(240),
}).strict()
export type ProjectDashboardPulseItem = z.infer<typeof ProjectDashboardPulseItemSchema>

export const ProjectDashboardPressureItemSchema = z.object({
  id: z.string().min(1).max(120),
  kind: z.enum(['customer_ticket', 'sentry_crash']),
  title: z.string().trim().min(1).max(200),
  priority: z.string().trim().max(40).optional(),
  href: z.string().trim().min(1).max(240),
}).strict()
export type ProjectDashboardPressureItem = z.infer<typeof ProjectDashboardPressureItemSchema>

export const ProjectDashboardCorrectionItemSchema = z.object({
  id: z.string().min(1).max(120),
  rule: z.string().trim().min(1).max(280),
  recurrenceCount: z.number().int().min(0),
  checkedCount: z.number().int().min(0).default(0),
  cleanStreak: z.number().int().min(0).default(0),
  lastNotes: z.string().trim().max(300).nullable().optional(),
  href: z.string().trim().min(1).max(240),
}).strict()
export type ProjectDashboardCorrectionItem = z.infer<typeof ProjectDashboardCorrectionItemSchema>

export const ProjectCorrectionActionBodySchema = z.object({
  action: z.enum(['kept', 'retire']),
  notes: z.string().trim().max(400).optional(),
}).strict()
export type ProjectCorrectionActionBody = z.infer<typeof ProjectCorrectionActionBodySchema>

export const ProjectQualityReadinessSchema = z.object({
  projectId: z.string().uuid(),
  isSoftwareProject: z.boolean(),
  hasSoftwareSignals: z.boolean(),
  hidden: z.boolean(),
  enabled: z.boolean(),
  canManage: z.boolean(),
  checks: z.array(ProjectQualityCheckItemSchema),
  missingCount: z.number().int().min(0),
  needsAction: z.array(ProjectDashboardActionItemSchema).max(12).default([]),
  engineeringPulse: z.array(ProjectDashboardPulseItemSchema).max(12).default([]),
  pressure: z.array(ProjectDashboardPressureItemSchema).max(12).default([]),
  regressedCorrections: z.array(ProjectDashboardCorrectionItemSchema).max(8).default([]),
}).strict()
export type ProjectQualityReadiness = z.infer<typeof ProjectQualityReadinessSchema>

export const UpdateProjectQualityReadinessBodySchema = z.object({
  hidden: z.boolean().optional(),
  enabled: z.boolean().optional(),
  dismissCheckId: ProjectQualityCheckIdSchema.optional(),
  restoreCheckId: ProjectQualityCheckIdSchema.optional(),
}).strict().refine(
  (body) =>
    body.hidden !== undefined
    || body.enabled !== undefined
    || body.dismissCheckId !== undefined
    || body.restoreCheckId !== undefined,
  { message: 'Provide at least one quality readiness update.' },
)
export type UpdateProjectQualityReadinessBody = z.infer<typeof UpdateProjectQualityReadinessBodySchema>

export const StoredProjectQualityPreferencesSchema = z.object({
  hidden: z.boolean().default(false),
  enabled: z.boolean().default(false),
  dismissed: z.array(ProjectQualityCheckIdSchema).max(PROJECT_QUALITY_CHECK_IDS.length).default([]),
}).strict()
export type StoredProjectQualityPreferences = z.infer<typeof StoredProjectQualityPreferencesSchema>

export const projectQualitySettingKey = (projectId: string): string =>
  `project.qualityReadiness:${projectId}`
