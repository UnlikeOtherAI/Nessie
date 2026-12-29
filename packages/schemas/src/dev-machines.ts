import { z } from 'zod'
import {
  T3LocalSnapshotSchema, T3SessionOrganizeRowSchema, T3SnapshotSequenceSchema,
  type T3LocalProjectIcon,
  type T3LocalProjectIconColor,
  type T3LocalSessionRow,
  type T3LocalThreadSection,
  type T3LocalThreadStatus,
} from '@nessie/executor-protocol/t3-local-sessions'
import { T3ConnectHostSchema } from '@nessie/executor-protocol/executor'
import { DevEnvironmentSchema } from './dev-work.js'
import { WorkingHoursSchema } from './working-hours.js'

export {
  T3ThreadGroupSchema, T3ThreadGroupNameSchema, T3ThreadOrganizeSchema, T3ThreadOrganizeResultSchema,
  T3LocalThreadIdSchema, T3ThreadOrganizeAccessSchema, T3TicketHoldSchema, isT3GroupAction, t3OrganizeCall,
  T3LocalOrganizeRequestSchema, T3LocalOrganizeReceiptSchema,
  T3ThreadGroupsAvailabilitySchema, foldT3ThreadGroupName, t3LocalSnapshotContents,
} from '@nessie/executor-protocol/t3-local-sessions'
export type {
  T3ThreadGroup, T3ThreadOrganize, T3ThreadOrganizeError, T3ThreadOrganizeResult, T3ThreadOrganizeState,
  T3LocalOrganizeRequest,
} from '@nessie/executor-protocol/t3-local-sessions'

export type {
  T3LocalProjectIcon,
  T3LocalProjectIconColor,
  T3LocalSessionRow,
  T3LocalThreadSection,
  T3LocalThreadStatus,
}

/**
 * Dev › Machines: what a computer may be used for, when, and how much of it is
 * taken (docs/plans/2026-12-07-dev-on-t3/overview.md). A machine here is a
 * paired computer (`Executor`); the same record carries its Dev settings.
 */

const time = z.string().datetime()
const percent = z.number().finite().min(0).max(100)
const bytes = z.number().finite().nonnegative()

/** A person's own workstation, or a machine the team keeps for its work. */
export const DevMachineKindSchema = z.enum(['personal', 'team'])
export type DevMachineKind = z.infer<typeof DevMachineKindSchema>

/** The two things a machine can be made available for, switched separately. */
export const DevUseSchema = z.enum(['sessions', 'builds'])
export type DevUse = z.infer<typeof DevUseSchema>

export const DevPlatformSchema = z.enum(['macos', 'windows', 'linux'])
export type DevPlatform = z.infer<typeof DevPlatformSchema>

/**
 * When a use applies. `within` means inside the listed hours; `outside` means
 * every other time, which is how "20:00 to 07:00 and weekends" is written:
 * outside Monday to Friday 07:00 to 20:00. In `outside` mode a day with no
 * hours is usable all day.
 */
export const DevHoursSchema = z.object({
  mode: z.enum(['within', 'outside']),
  hours: WorkingHoursSchema,
}).strict()
export type DevHours = z.infer<typeof DevHoursSchema>

/** One use: on or off, and its hours; `hours: null` is any time. */
export const DevUseAvailabilitySchema = z.object({
  enabled: z.boolean(),
  hours: DevHoursSchema.nullable(),
}).strict()
export type DevUseAvailability = z.infer<typeof DevUseAvailabilitySchema>

export const DEV_MAX_SESSIONS_LIMIT = 64

/** What the machine's owner (or a team admin, for a team machine) decides. */
export const DevMachineSettingsSchema = z.object({
  kind: DevMachineKindSchema,
  sessions: DevUseAvailabilitySchema,
  builds: DevUseAvailabilitySchema,
  /** Coding sessions that may run here at once, sub-agent threads included. */
  maxSessions: z.number().int().min(1).max(DEV_MAX_SESSIONS_LIMIT),
  /** A personal computer takes team tickets only while this is on. */
  lendToTeam: z.boolean(),
}).strict()
export type DevMachineSettings = z.infer<typeof DevMachineSettingsSchema>

export const DevMachineSettingsUpdateSchema = DevMachineSettingsSchema.partial().strict()
  .refine((value) => Object.keys(value).length > 0, { message: 'EMPTY_UPDATE' })
export type DevMachineSettingsUpdate = z.infer<typeof DevMachineSettingsUpdateSchema>

/**
 * Why a machine is not taking a use right now. One vocabulary for the Machines
 * page, the "Run on…" list, a refused start and the agent's capacity read.
 */
export const DevAdmissionReasonSchema = z.enum([
  'offline',
  'turned_off',
  'owner_paused',
  'work_paused',
  'sessions_off',
  'builds_off',
  'outside_hours',
  'slots_full',
  'not_lent',
  'platform_mismatch',
  'pinned_elsewhere',
  'no_access',
])
export type DevAdmissionReason = z.infer<typeof DevAdmissionReasonSchema>

/** A use right now: open, or closed for one reason, and when that next changes. */
export const DevUseNowSchema = z.object({
  available: z.boolean(),
  reason: DevAdmissionReasonSchema.nullable(),
  /** The next instant hours or a timed pause change the answer; null when none is scheduled. */
  changesAt: time.nullable(),
}).strict()
export type DevUseNow = z.infer<typeof DevUseNowSchema>

/** "Pause everything now": who paused all work on the machine, and until when. */
export const DevPauseSchema = z.object({
  pausedAt: time,
  /** Null means until somebody resumes it. */
  until: time.nullable(),
  by: z.object({ kind: z.enum(['person', 'agent']), name: z.string().max(200) }).strict().nullable(),
}).strict()
export type DevPause = z.infer<typeof DevPauseSchema>

export const DevPauseBodySchema = z.object({ until: time.nullable() }).strict()
export type DevPauseBody = z.infer<typeof DevPauseBodySchema>

/** One thing running on a machine, named by its ticket where it has one. */
export const DevMachineWorkSchema = z.object({
  sessionId: z.string().min(1).max(200),
  source: z.enum(['t3', 'native']),
  title: z.string().max(300),
  ticket: z.object({
    taskId: z.string().uuid(),
    key: z.string().max(40),
    title: z.string().max(300),
  }).strict().nullable(),
}).strict()
export type DevMachineWork = z.infer<typeof DevMachineWorkSchema>

/** An account's remaining allowance, without its name: the agent never sees who it is. */
export const DevAllowanceSchema = z.object({
  label: z.string().max(100),
  provider: z.string().max(40),
  remainingPercent: percent,
  resetsAt: time.nullable(),
}).strict()
export type DevAllowance = z.infer<typeof DevAllowanceSchema>

// Only the personal connection dialog asks for these addresses. They must
// never enter machine inventory, ticket placement or agent responses.
export const T3ComputersSchema = z.array(z.object({
  id: z.string().uuid(),
  label: z.string().max(200),
  t3ConnectHost: T3ConnectHostSchema,
}).strict()).max(200)
export type T3Computer = z.infer<typeof T3ComputersSchema>[number]

export const T3SessionRowSchema = T3SessionOrganizeRowSchema
export type T3SessionRow = z.infer<typeof T3SessionRowSchema>

export const T3SessionListsSchema = z.array(z.object({
  executorId: z.string().uuid(),
  label: z.string().max(200),
  enabled: z.boolean(),
  available: z.boolean(),
  serviceOnly: z.boolean().default(false),
  snapshot: T3LocalSnapshotSchema.extend({ rows: z.array(T3SessionRowSchema).max(1000) }).nullable(),
  snapshotRevision: z.string().optional(),
  snapshotSequence: T3SnapshotSequenceSchema.optional(),
}).strict()).max(200)
export type T3SessionList = z.infer<typeof T3SessionListsSchema>[number]

export const DevMachineSchema = z.object({
  id: z.string().uuid(),
  label: z.string().max(200),
  os: DevPlatformSchema.nullable(),
  /** The computer's own status, as the Computers list says it. */
  status: z.string().max(40),
  viewer: z.object({ owns: z.boolean(), canManage: z.boolean() }).strict(),
  settings: DevMachineSettingsSchema,
  pause: DevPauseSchema.nullable(),
  sessions: z.object({ running: z.number().int().nonnegative(), limit: z.number().int().positive() }).strict(),
  now: z.object({ sessions: DevUseNowSchema, builds: DevUseNowSchema }).strict(),
  /** The latest reading the computer sent; null when it has sent none or it is stale. */
  load: z.object({
    cpu: percent.nullable(),
    memoryUsedBytes: bytes.nullable(),
    memoryTotalBytes: bytes.positive().nullable(),
    cores: z.number().int().positive().nullable(),
    capturedAt: time,
  }).strict().nullable(),
  /** What runs here. Empty for a personal computer the viewer does not own. */
  work: z.array(DevMachineWorkSchema).max(DEV_MAX_SESSIONS_LIMIT),
}).strict()
export type DevMachine = z.infer<typeof DevMachineSchema>

export const DevMachinesResponseSchema = z.object({ machines: z.array(DevMachineSchema).max(200) }).strict()
export type DevMachinesResponse = z.infer<typeof DevMachinesResponseSchema>

// ─── Placement: which machine works a ticket ─────────────────────────────

/** What a person said about where a ticket's work may run. Absent means no preference. */
export const DevPlacementSchema = z.object({
  platform: DevPlatformSchema.nullable(),
  pinnedMachineId: z.string().uuid().nullable(),
}).strict()
export type DevPlacement = z.infer<typeof DevPlacementSchema>

export const DevPlacementOptionSchema = z.object({
  machineId: z.string().uuid(),
  label: z.string().max(200),
  kind: DevMachineKindSchema,
  os: DevPlatformSchema.nullable(),
  eligible: z.boolean(),
  reason: DevAdmissionReasonSchema.nullable(),
  changesAt: time.nullable(),
  sessions: z.object({ running: z.number().int().nonnegative(), limit: z.number().int().positive() }).strict(),
}).strict()
export type DevPlacementOption = z.infer<typeof DevPlacementOptionSchema>

/** `GET /api/v1/executors/dev/placement/:taskId`: the preference and every machine with its reason. */
export const DevPlacementViewSchema = z.object({
  placement: DevPlacementSchema,
  canEdit: z.boolean(),
  /** Team machines first, then the viewer's own, then lent ones; eligible before not. */
  options: z.array(DevPlacementOptionSchema).max(200),
}).strict()
export type DevPlacementView = z.infer<typeof DevPlacementViewSchema>

const repositoryCheckout = z.enum(['matched', 'unknown']).optional()
const omitted = z.number().int().nonnegative().optional()
export const DevCapacityEnvironmentSchema = DevEnvironmentSchema.pick({ id: true, projects: true }).extend({
  t3EnvironmentId: z.string().min(1).max(200).optional(),
  repositoryCheckout,
  projectsOmitted: omitted,
  workspacesOmitted: omitted,
  writer: z.object({ requestKey: z.string().uuid(), sessionId: z.string().uuid() }).optional(),
  workspaces: z.array(z.object({
    t3ProjectId: z.string(), installed: z.array(z.string()), choicesOmitted: omitted,
    nextModelOffset: omitted, choices: z.array(z.object({
      driver: z.string(), choiceId: z.string(), modelsOmitted: omitted,
      allowance: z.enum(['unknown', 'exhausted', 'remaining']).optional(),
      allowanceRank: z.number().int().positive().optional(),
      models: z.array(z.object({
        model: z.string(), effortOptionId: z.string().nullable(), efforts: z.array(z.string()),
        options: z.array(z.object({ id: z.string(), values: z.array(z.union([z.string(), z.boolean()])) })).optional(),
        optionsOmitted: omitted,
      })),
    })),
  })).optional(),
})
const t3Model = z.string().min(1).max(200)
export const DevT3SelectionSchema = z.object({
  environmentId: z.string().uuid(), t3ProjectId: z.string().min(1).max(200),
  choiceId: z.string().min(1).max(200), model: t3Model, effort: z.string().min(1).max(64).optional(),
  reason: z.string().trim().min(1).max(300), observedAt: time,
}).strict()
export const DevT3ReadinessInputSchema = z.object({
  projectId: z.string().uuid().optional().describe('Nessie project ID for project-specific history. A direct conversation can check team registrations without it.'),
  ticketStatus: z.literal(true).optional().describe('With projectId, check your visible assignments without opening sessions.'),
  after: z.string().uuid().optional().describe('Continue a ticketStatus page using its returned cursor.'),
  environmentId: z.string().uuid().optional(), t3ProjectId: z.string().min(1).max(200).optional(),
  announced: z.array(t3Model).max(20).optional(), selection: DevT3SelectionSchema.optional(),
}).strict()
export type DevT3ReadinessInput = z.infer<typeof DevT3ReadinessInputSchema>

export const DevMachinesInputSchema = z.object({
  projectId: z.string().uuid().optional(),
  machineOffset: z.number().int().min(0).max(200).optional()
    .describe('Use nextMachineOffset from the previous dev_machines report.'),
  machineId: z.string().uuid().optional().describe('Inspect the launch details for one listed Computer.'),
  environmentId: z.string().uuid().optional().describe('Inspect one granted environment after catalogue shortening.'),
  t3ProjectId: z.string().min(1).max(200).optional().describe('Inspect one T3 project within environmentId.'),
  modelOffset: z.number().int().nonnegative().safe().optional()
    .describe('For a ticket, name environmentId and t3ProjectId and use 0 or nextModelOffset to page through models.'),
}).strict()
export type DevMachinesInput = z.infer<typeof DevMachinesInputSchema>
export type DevT3Selection = z.infer<typeof DevT3SelectionSchema>

const devHostFacts = {
  localT3: z.enum(['available', 'unavailable', 'unknown']).optional(),
  memoryFreeBytes: bytes.nullable().optional(),
  activeT3Sessions: z.number().int().nonnegative().nullable().optional(),
  standaloneT3: z.object({ available: z.boolean(), reason: z.string().nullable() }).optional(),
  toolchain: z.record(z.string(), z.enum(['available', 'missing', 'unknown'])).nullable().optional(),
}

export const StandaloneT3RepositoryStatusSchema = z.object({
  code: z.enum(['ready', 't3_repository_webhook_required', 't3_repository_selection_required']),
  nextStep: z.enum(['check_t3_checkout', 'verify_project_repository_webhook', 'choose_verified_repository']),
  message: z.string(),
  repositories: z.array(z.object({ repository: z.string(), baseRef: z.string() })),
  repositoriesTruncated: z.boolean(),
  repositoriesOmitted: z.number().int().nonnegative(),
})

const capacityOmissions = {
  machinesOmitted: omitted,
  nextMachineOffset: z.number().int().nonnegative().optional(),
  unassignedEnvironmentsOmitted: omitted,
}

export const DevAgentCapacitySchema = z.object({
  ...capacityOmissions,
  machines: z.array(DevMachineSchema.pick({ id: true, label: true, sessions: true, now: true, load: true }).extend({
    ...devHostFacts, kind: DevMachineKindSchema, platform: DevPlatformSchema.nullable(),
    allowances: z.array(DevAllowanceSchema), allowancesOmitted: omitted, toolchainOmitted: omitted,
    repositoryCheckout, environmentsOmitted: omitted,
    environments: z.array(DevCapacityEnvironmentSchema),
  })),
  unassignedEnvironments: z.array(DevCapacityEnvironmentSchema),
  placement: DevPlacementSchema.nullable(),
  standaloneRepository: StandaloneT3RepositoryStatusSchema.optional(),
}).strict()

// Ticket runs receive a projection of admission facts only. Strip private labels,
// load, subscription records, raw capacities and any fields added to telemetry.
export const TicketPlacementCatalogueSchema = z.object({
  catalogue: z.literal('ticket-placement/v1'),
  /** The ticket's last finished session. It can still be read. */
  endedSessionId: z.string().uuid().optional(),
  ...capacityOmissions,
  machines: z.array(z.object({ id: z.string().uuid(), platform: DevPlatformSchema.nullable(),
    now: z.object({ sessions: DevUseNowSchema, builds: DevUseNowSchema }),
    repositoryCheckout, environmentsOmitted: omitted, environments: z.array(DevCapacityEnvironmentSchema) })),
  unassignedEnvironments: z.array(DevCapacityEnvironmentSchema),
  placement: DevPlacementSchema.nullable(),
})
