import { z } from 'zod'

import {
  DeepTestControlReviewBodySchema,
  DeepTestCreateProjectBodySchema,
  DeepTestFindingDecisionSchema,
  DeepTestIgnoreFindingsBodySchema,
  DeepTestImportFindingsBodySchema,
  DeepTestInferenceIdSchema,
  DeepTestRepositoryBodySchema,
  DeepTestReportFormatSchema,
  DeepTestReviewQuerySchema,
  DeepTestSeveritySchema,
  DeepTestStartReviewBodySchema,
  DeepTestTrackKindSchema,
} from './deeptest.js'

/**
 * What a program can do with code reviews and what each step takes. The paired MCP server offers one tool
 * for each (`nessie_code_review_<name>`) and Nessie's own agents one action, so neither falls behind the
 * other. A repository's access token is never an argument: the person types it on the review page.
 */
const projectId = z.string().uuid().describe('The project.')
const reviewId = DeepTestReviewQuerySchema.shape.reviewId.describe('A review of the project. Absent is the latest.')
const findingId = z.string().trim().min(1).max(64).describe('A finding, from the list of findings.')
const track = DeepTestTrackKindSchema.optional().describe('One kind of review: security, decepticon or architecture.')
const repository = DeepTestRepositoryBodySchema.omit({ token: true })

export const CODE_REVIEW_READ_INPUTS = {
  project_list: {},
  get: { projectId, reviewId },
  finding_list: {
    projectId,
    reviewId,
    severities: z.array(DeepTestSeveritySchema).min(1).max(4).optional(),
    decision: DeepTestFindingDecisionSchema.optional(),
    track,
    rule: z.string().max(300).optional().describe('A rule key from an earlier finding.'),
    area: z.string().max(1000).optional().describe('A folder from an earlier finding.'),
    offset: z.number().int().min(0).default(0),
    limit: z.number().int().min(1).max(200).default(50),
  },
  finding_get: { projectId, findingId },
  report_get: {
    projectId,
    reviewId,
    reportId: z.string().trim().min(1).max(64).describe('A report listed with the project’s reviews.'),
    offset: z.number().int().min(0).default(0).describe('Where to go on reading, from nextOffset.'),
  },
}

export const CODE_REVIEW_CHANGE_INPUTS = {
  start: {
    projectId,
    repository: repository.optional()
      .describe('What to review. Needed for a project’s first review; changes what is reviewed when given later.'),
    tracks: DeepTestStartReviewBodySchema.shape.tracks,
    inference: DeepTestInferenceIdSchema.default('external'),
    scope: DeepTestStartReviewBodySchema.shape.scope.describe('Review only what changed since a commit or branch.'),
    decepticon: DeepTestStartReviewBodySchema.shape.decepticon,
  },
  control: {
    projectId,
    reviewId,
    track,
    // Beside the operation's own name in an agent's call, so it is not called `action`.
    command: DeepTestControlReviewBodySchema.shape.action,
    reason: DeepTestControlReviewBodySchema.shape.reason,
  },
  repository_set: {
    projectId,
    ...repository.shape,
    removeToken: z.boolean().default(false),
  },
  findings_import: { projectId, ...DeepTestImportFindingsBodySchema.omit({ epicTitles: true }).shape },
  findings_ignore: { projectId, ...DeepTestIgnoreFindingsBodySchema.shape },
  report_request: { projectId, reviewId, track, format: DeepTestReportFormatSchema.default('markdown') },
  security_project_create: {
    ...DeepTestCreateProjectBodySchema.pick({ name: true, userIds: true, inference: true }).shape,
    ...repository.shape,
    tracks: DeepTestStartReviewBodySchema.shape.tracks,
  },
  member_set: { projectId, userId: z.string().uuid(), member: z.boolean() },
}

export const CODE_REVIEW_INPUTS = { ...CODE_REVIEW_READ_INPUTS, ...CODE_REVIEW_CHANGE_INPUTS }
export type CodeReviewOperation = keyof typeof CODE_REVIEW_INPUTS
export type CodeReviewInput<Operation extends CodeReviewOperation> =
  z.output<z.ZodObject<(typeof CODE_REVIEW_INPUTS)[Operation]>>

export const isCodeReviewRead = (operation: CodeReviewOperation): operation is keyof typeof CODE_REVIEW_READ_INPUTS =>
  operation in CODE_REVIEW_READ_INPUTS

export const CODE_REVIEWS_READ_TOOL_ID = 'code_reviews_read'
export const CODE_REVIEWS_CHANGE_TOOL_ID = 'code_reviews_change'

const reads = CODE_REVIEW_READ_INPUTS
export const CodeReviewsReadInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('project_list'), ...reads.project_list }).strict(),
  z.object({ action: z.literal('get'), ...reads.get }).strict(),
  z.object({ action: z.literal('finding_list'), ...reads.finding_list }).strict(),
  z.object({ action: z.literal('finding_get'), ...reads.finding_get }).strict(),
  z.object({ action: z.literal('report_get'), ...reads.report_get }).strict(),
])

const changes = CODE_REVIEW_CHANGE_INPUTS
export const CodeReviewsChangeInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), ...changes.start }).strict(),
  z.object({ action: z.literal('control'), ...changes.control }).strict(),
  z.object({ action: z.literal('repository_set'), ...changes.repository_set }).strict(),
  z.object({ action: z.literal('findings_import'), ...changes.findings_import }).strict(),
  z.object({ action: z.literal('findings_ignore'), ...changes.findings_ignore }).strict(),
  z.object({ action: z.literal('report_request'), ...changes.report_request }).strict(),
  z.object({ action: z.literal('security_project_create'), ...changes.security_project_create }).strict(),
  z.object({ action: z.literal('member_set'), ...changes.member_set }).strict(),
])

/** Worker-to-API request of an agent's code-review tool. */
export const CodeReviewsAgentOperationSchema = z.object({
  operation: z.literal('code_reviews'),
  call: z.discriminatedUnion('tool', [
    z.object({ tool: z.literal(CODE_REVIEWS_READ_TOOL_ID), input: CodeReviewsReadInputSchema }).strict(),
    z.object({ tool: z.literal(CODE_REVIEWS_CHANGE_TOOL_ID), input: CodeReviewsChangeInputSchema }).strict(),
  ]),
}).strict()
export type CodeReviewsAgentOperation = z.infer<typeof CodeReviewsAgentOperationSchema>
export const CodeReviewsAgentAnswerSchema = z.object({
  result: z.unknown(),
  /** The ordinary project the answer is about: whoever may open it may hear it. Null keeps it to the person asking. */
  projectId: z.string().uuid().nullable(),
})
export type CodeReviewsAgentAnswer = { result: unknown; projectId: string | null }
