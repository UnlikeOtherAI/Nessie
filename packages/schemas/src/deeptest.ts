import { z } from 'zod'

export const DeepTestIdentityRefusalSchema = z.enum(['cancelled', 'expired', 'mismatch', 'unreadable'])

export const DeepTestIdentityCheckSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('none') }),
  z.object({ state: z.literal('checking') }),
  z.object({ state: z.literal('refused'), reason: DeepTestIdentityRefusalSchema }),
  z.object({ state: z.literal('verified'), at: z.string(), name: z.string() }),
])

export const DeepTestAgreementSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('unsigned') }),
  z.object({ state: z.literal('asked'), askedAt: z.string(), askedName: z.string() }),
  z.object({ state: z.literal('signed'), at: z.string(), by: z.string(), role: z.string() }),
])

export const DeepTestAgreementDocumentSchema = z.object({
  draft: z.boolean(),
  revisedAt: z.string(),
  version: z.string(),
  sections: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      paragraphs: z.array(z.string()),
    }),
  ),
})

export const DeepTestWaitingProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  addedAt: z.string(),
  addedBy: z.string(),
})

export const DeepTestAccessResponseSchema = z.object({
  access: z.object({
    agreement: DeepTestAgreementSchema,
    identity: DeepTestIdentityCheckSchema,
    organisation: z.string(),
    viewerName: z.string(),
    waiting: z.array(DeepTestWaitingProjectSchema),
  }),
  document: DeepTestAgreementDocumentSchema,
  configured: z.object({
    uoaCompliance: z.boolean(),
    deepTestService: z.boolean(),
  }),
})

export const DeepTestSeveritySchema = z.enum(['critical', 'high', 'medium', 'low'])
export const DeepTestConfidenceSchema = z.enum(['confirmed', 'likely', 'unchecked'])
export const DeepTestTicketProgressSchema = z.enum(['doing', 'fixed', 'todo', 'verified'])
export const DeepTestReviewStateSchema = z.enum(['failed', 'finished', 'preparing', 'running', 'stopped', 'stuck'])
export const DeepTestRepositoryHostSchema = z.enum(['git', 'github', 'gitlab'])
export const DeepTestTrackKindSchema = z.enum(['security', 'decepticon', 'architecture'])
export const DeepTestReportFormatSchema = z.enum(['html', 'json', 'markdown', 'pdf'])

export const DeepTestReviewPartSchema = z.object({
  kind: DeepTestTrackKindSchema,
  investigationId: z.string().optional(),
  state: DeepTestReviewStateSchema.optional(),
  paused: z.boolean().optional(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  completion: z.number().min(0).max(1).optional(),
  findings: z.number().int().nonnegative().optional(),
  statusReason: z.string().nullable().optional(),
  decepticonStage: z.string().nullable().optional(),
})

export const DeepTestReviewSchema = z.object({
  id: z.string(),
  jobId: z.string().nullable().optional(),
  tracks: z.array(DeepTestTrackKindSchema).optional(),
  scopeKind: z.enum(['full', 'partial']).optional(),
  changedSince: z.string().nullable().optional(),
  branch: z.string(),
  commit: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  findings: z.number().int().nonnegative(),
  state: DeepTestReviewStateSchema,
  /** Somebody paused it and can resume it. Its state is `stopped`, which a client without pausing reads correctly. */
  paused: z.boolean().optional(),
  stuck: z.literal('access').optional(),
  parts: z.array(DeepTestReviewPartSchema),
})

export const DeepTestSecurityProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  open: z.object({
    critical: z.number().int().nonnegative(),
    high: z.number().int().nonnegative(),
    medium: z.number().int().nonnegative(),
    low: z.number().int().nonnegative(),
  }),
  repository: z.object({
    host: DeepTestRepositoryHostSchema,
    label: z.string(),
    branch: z.string(),
  }),
  defaultTracks: z.array(DeepTestTrackKindSchema).optional(),
  decepticonTarget: z.string().nullable().optional(),
  review: DeepTestReviewSchema.nullable(),
})

export const DeepTestAccessPersonSchema = z.object({
  id: z.string(),
  name: z.string(),
  projects: z.array(z.string()),
  state: z.enum(['checking', 'invited', 'refused', 'verified']),
  verifiedAt: z.string().optional(),
})

export const DeepTestProjectsResponseSchema = z.object({
  locked: z.boolean(),
  projects: z.array(DeepTestSecurityProjectSchema),
  waiting: z.array(DeepTestWaitingProjectSchema),
  people: z.array(DeepTestAccessPersonSchema),
})

export const DeepTestFindingSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  severity: DeepTestSeveritySchema,
  confidence: DeepTestConfidenceSchema,
  where: z.string(),
  track: DeepTestTrackKindSchema.optional(),
  jobId: z.string().nullable().optional(),
  ticket: z
    .object({
      id: z.string().optional(),
      key: z.string(),
      progress: DeepTestTicketProgressSchema,
    })
    .nullable(),
})

export const DeepTestCodeExcerptSchema = z.object({
  path: z.string(),
  startLine: z.number().int().positive(),
  lines: z.array(z.string()),
  highlight: z.tuple([z.number().int().positive(), z.number().int().positive()]).optional(),
  verified: z.boolean(),
})

export const DeepTestFindingDetailSchema = DeepTestFindingSummarySchema.extend({
  statement: z.string(),
  rule: z.string(),
  foundAt: z.string(),
  fixBy: z.string(),
  scoring: z.object({
    exploitability: z.number(),
    exposure: z.number(),
    impact: z.number(),
  }),
  found: z.array(z.string()),
  impact: z.array(z.string()),
  path: z.array(z.string()),
  fix: z.array(z.string()),
  evidence: z.array(DeepTestCodeExcerptSchema),
  fixExample: DeepTestCodeExcerptSchema.optional(),
  checklist: z.array(z.object({ text: z.string(), passed: z.boolean().nullable() })),
  secondOpinion: z.discriminatedUnion('state', [
    z.object({ state: z.literal('agreed'), text: z.string() }),
    z.object({ state: z.literal('lowered'), from: DeepTestSeveritySchema, text: z.string() }),
    z.object({ state: z.literal('none') }),
  ]),
})

export const DeepTestCoverageSchema = z.object({
  files: z.object({
    total: z.number().int().nonnegative(),
    checked: z.number().int().nonnegative(),
    context: z.number().int().nonnegative(),
    leftOut: z.number().int().nonnegative(),
  }),
  limits: z.array(z.string()),
  rules: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      checked: z.number().int().nonnegative(),
      passed: z.number().int().nonnegative(),
      problems: z.number().int().nonnegative(),
      undecided: z.number().int().nonnegative(),
    }),
  ),
})

export const DeepTestReportSchema = z.object({
  id: z.string(),
  investigationId: z.string(),
  jobId: z.string().nullable().optional(),
  track: DeepTestTrackKindSchema.nullable().optional(),
  format: z.string(),
  status: z.enum(['requested', 'rendering', 'ready', 'failed']),
  contentType: z.string().nullable(),
  sizeBytes: z.number().int().nullable(),
  digest: z.string().nullable(),
  error: z.string().nullable(),
  createdAt: z.string(),
  completedAt: z.string().nullable(),
})

export const DeepTestFindingAnnouncementSchema = z.object({
  eventSeq: z.number().int(),
  eventType: z.enum(['finding.proposed', 'finding.validated', 'finding.rejected', 'finding.updated']),
  at: z.string(),
  jobId: z.string().nullable(),
  track: DeepTestTrackKindSchema.nullable(),
  investigationId: z.string(),
  findingId: z.string(),
  title: z.string(),
  severity: DeepTestSeveritySchema,
  status: z.string(),
  where: z.string(),
})

export const DeepTestProjectDetailResponseSchema = z.object({
  project: DeepTestSecurityProjectSchema,
  reviews: z.array(DeepTestReviewSchema),
  findings: z.array(DeepTestFindingSummarySchema),
  coverage: DeepTestCoverageSchema.nullable(),
  reports: z.array(DeepTestReportSchema).default([]),
  liveWsPath: z.string().nullable().optional(),
  memberCount: z.number().int().nonnegative(),
  members: z.array(DeepTestAccessPersonSchema),
})

export const DeepTestStartKycBodySchema = z.object({
  returnUrl: z.string().url().max(2048),
})

export const DeepTestSignAgreementBodySchema = z.object({
  role: z.string().trim().min(2).max(120),
  version: z.string().trim().min(1).max(40),
})

export const DeepTestAskToSignBodySchema = z.object({
  userId: z.string().uuid(),
})

export const DeepTestDecepticonConfigSchema = z.object({
  target: z.string().trim().min(1).max(2048).optional(),
  workspace: z.string().trim().min(1).max(1024).optional(),
  instruction: z.string().trim().min(1).max(4000).optional(),
  approveRoe: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
})

export const DeepTestReviewScopeInputSchema = z.object({
  changedSince: z.string().trim().min(1).max(200).optional(),
})

const UniqueTracksSchema = z
  .array(DeepTestTrackKindSchema)
  .min(1)
  .max(3)
  .refine((items) => new Set(items).size === items.length, 'Tracks must be unique')

export const DeepTestCreateProjectBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  host: DeepTestRepositoryHostSchema,
  repository: z.string().trim().min(1).max(2048),
  branch: z.string().trim().min(1).max(255),
  token: z.string().trim().min(1).max(4096).optional(),
  userIds: z.array(z.string().uuid()).max(100).default([]),
  tracks: UniqueTracksSchema.default(['security']),
  decepticon: DeepTestDecepticonConfigSchema.optional(),
  scope: DeepTestReviewScopeInputSchema.optional(),
})

export const DeepTestStartReviewBodySchema = z.object({
  tracks: UniqueTracksSchema.optional(),
  decepticon: DeepTestDecepticonConfigSchema.optional(),
  scope: DeepTestReviewScopeInputSchema.optional(),
})

export const DeepTestRequestReportBodySchema = z.object({
  format: DeepTestReportFormatSchema.default('html'),
  track: DeepTestTrackKindSchema.optional(),
})

export const DeepTestControlReviewBodySchema = z.object({
  action: z.enum(['pause', 'resume', 'cancel', 'retry-blocked']),
  track: DeepTestTrackKindSchema.optional(),
  reason: z.string().max(4000).optional(),
})

export const DeepTestAddMemberBodySchema = z.object({
  userId: z.string().uuid(),
})
