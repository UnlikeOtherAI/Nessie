import { z } from 'zod'

/**
 * Per-project autonomous work drive modes (docs/standards/project-autonomous-drive.md).
 *
 * - `off`: no autonomous backlog pickup (only manual human moves/assignments start work).
 * - `steady`: conservative autonomous pickup (default 2 active non-review tickets).
 * - `high`: accelerated autonomous pickup (default 4 active non-review tickets).
 * - `max`: full-throttle autonomous pickup up to available Computer capacity (default 8).
 */
export const PROJECT_AUTONOMOUS_DRIVE_MODES = ['off', 'steady', 'high', 'max'] as const
export type ProjectAutonomousDriveMode = (typeof PROJECT_AUTONOMOUS_DRIVE_MODES)[number]

export const PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT = 16
export const PROJECT_DRIVE_REVIEW_QUESTION_LIMIT = 5

export const PROJECT_AUTONOMOUS_DRIVE_DEFAULT_PARALLEL: Record<ProjectAutonomousDriveMode, number> = {
  off: 0,
  steady: 2,
  high: 4,
  max: 8,
}

export const effectiveAutonomousDriveParallel = (
  mode: ProjectAutonomousDriveMode,
  maxParallel: number | null | undefined,
): number => {
  if (mode === 'off') return 0
  if (typeof maxParallel === 'number' && Number.isInteger(maxParallel)) {
    return Math.max(0, Math.min(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT, maxParallel))
  }
  return PROJECT_AUTONOMOUS_DRIVE_DEFAULT_PARALLEL[mode]
}

export const ProjectAutonomousDriveModeSchema = z.enum(PROJECT_AUTONOMOUS_DRIVE_MODES)

export const ProjectAutonomousDriveSetBodySchema = z.object({
  agentId: z.string().uuid(),
  mode: ProjectAutonomousDriveModeSchema,
  maxParallel: z.number().int().min(0).max(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT).nullable().optional(),
  note: z.string().trim().max(400).nullable().optional(),
}).strict()

export type ProjectAutonomousDriveSetBody = z.infer<typeof ProjectAutonomousDriveSetBodySchema>

export const ProjectAutonomousDriveSummarySchema = z.object({
  projectId: z.string().uuid(),
  projectName: z.string(),
  agentId: z.string().uuid(),
  agentName: z.string(),
  mode: ProjectAutonomousDriveModeSchema,
  maxParallel: z.number().int().min(0).max(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT).nullable(),
  effectiveMaxParallel: z.number().int().min(0).max(PROJECT_AUTONOMOUS_DRIVE_MAX_PARALLEL_LIMIT),
  activeInProgress: z.number().int().min(0),
  activeReview: z.number().int().min(0),
  unblockedBacklog: z.number().int().min(0),
  followUp: z.object({
    reviewQuestionTaskIds: z.array(z.string().uuid()).max(PROJECT_DRIVE_REVIEW_QUESTION_LIMIT),
    doneWithUncheckedEvals: z.number().int().min(0),
    uncheckedEvalsOnDone: z.number().int().min(0),
    inProgressWithoutWork: z.number().int().min(0),
  }).strict(),
  triggerId: z.string().uuid().nullable(),
  triggerEnabled: z.boolean(),
  authorizedByUserId: z.string().uuid().nullable(),
  authorizedAt: z.string().datetime().nullable(),
  note: z.string().nullable(),
}).strict()

export type ProjectAutonomousDriveSummary = z.infer<typeof ProjectAutonomousDriveSummarySchema>
