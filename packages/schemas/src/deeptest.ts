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

export const DeepTestReviewSchema = z.object({
  id: z.string(),
  branch: z.string(),
  commit: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  findings: z.number().int().nonnegative(),
  state: DeepTestReviewStateSchema,
  stuck: z.enum(['blocked', 'paused']).optional(),
  parts: z.array(
    z.object({
      kind: z.enum(['architecture', 'security']),
      done: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
    }),
  ),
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

export const DeepTestProjectDetailResponseSchema = z.object({
  project: DeepTestSecurityProjectSchema,
  reviews: z.array(DeepTestReviewSchema),
  findings: z.array(DeepTestFindingSummarySchema),
  coverage: DeepTestCoverageSchema.nullable(),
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

export const DeepTestCreateProjectBodySchema = z.object({
  name: z.string().trim().min(1).max(120),
  host: DeepTestRepositoryHostSchema,
  repository: z.string().trim().min(1).max(2048),
  branch: z.string().trim().min(1).max(255),
  token: z.string().trim().min(1).max(4096).optional(),
  userIds: z.array(z.string().uuid()).max(100).default([]),
})

export const DeepTestAddMemberBodySchema = z.object({
  userId: z.string().uuid(),
})
