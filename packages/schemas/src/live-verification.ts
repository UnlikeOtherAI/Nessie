import { z } from 'zod'
import { detectSecrets } from './secret-scan.js'
import { HumanAuthorizationOriginSchema } from '@nessie/executor-protocol/access-context'

export const DeliveryShaSchema = z.string().regex(/^[a-f0-9]{40}$/u)

export const LiveVerificationUrlSchema = z.string().trim().max(2048).url().refine(value => {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
}, 'Use an HTTPS address without credentials, query parameters or a fragment.').transform(value => value.replace(/\/$/u, ''))

export const LiveVerificationTargetSchema = z.object({
  url: LiveVerificationUrlSchema.refine(value => new URL(value).pathname === '/'),
  forgejoRepository: LiveVerificationUrlSchema
    .refine(value => /^\/[\w.-]+\/[\w.-]+$/u.test(new URL(value).pathname)).optional(),
  sandbox: z.object({ projectId: z.string().uuid(), boardId: z.string().uuid() }).strict().optional(),
}).strict()

const ForgejoPullRequestUrl = LiveVerificationUrlSchema.refine(value => {
  const url = new URL(value)
  return /^\/[\w.-]+\/[\w.-]+\/pulls\/[1-9]\d*$/u.test(url.pathname)
}, 'Enter the URL of the merged Forgejo pull request.')

export const LiveVerificationAuthorityChangeSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('record_merge'), mergedSha: DeliveryShaSchema, pullRequestUrl: ForgejoPullRequestUrl }).strict(),
  z.object({ action: z.literal('assign_tester'), agentId: z.string().uuid(), writerAgentId: z.string().uuid().nullable() }).strict(),
  z.object({ action: z.literal('remove_tester') }).strict(),
])

export const LiveVerificationAuthoritySchema = z.object({
  projectId: z.string().uuid(),
  merge: z.object({ id: z.string().uuid(), mergedSha: DeliveryShaSchema, pullRequestUrl: ForgejoPullRequestUrl,
    recordedByUserId: z.string().uuid(), recordedAt: z.string().datetime(),
    hostConfirmation: z.literal('not_confirmed').default('not_confirmed') }).optional(),
  tester: z.object({ agentId: z.string().uuid(), writerAgentId: z.string().uuid().nullable(),
    assignedByUserId: z.string().uuid(), assignedAt: z.string().datetime() }).optional(),
  wakeOrigin: HumanAuthorizationOriginSchema.optional(),
})
export type LiveVerificationAuthorityChange = z.infer<typeof LiveVerificationAuthorityChangeSchema>
export type LiveVerificationAuthority = z.infer<typeof LiveVerificationAuthoritySchema>

export const LiveBlockedReasonSchema = z.enum(['human_click', 'hardware', 'external_credential'])

const probeOnlyPaths = new Set(['/health', '/health/ready', '/api/health', '/api/health/ready', '/api/version'])

const isFeaturePath = (path: string) => {
  const parsed = URL.parse(path, 'https://nessie.invalid')
  if (!parsed) return false
  try {
    const pathname = decodeURIComponent(parsed.pathname)
    return !parsed.search && !detectSecrets(pathname).length
      && !probeOnlyPaths.has(pathname.replace(/\/+$/u, ''))
  } catch {
    return false
  }
}

export const LiveVerificationEvalSchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('http_get'),
    path: z.string().max(1000).regex(/^\/(?![\/\\])[^\\#\s]*$/u)
      .refine(isFeaturePath),
    expectedStatus: z.number().int().min(200).max(499),
    expectedText: z.string().min(1).max(2000).refine(value => !detectSecrets(value).length),
  }).strict(),
  z.object({ method: z.literal('sandbox_ticket') }).strict(),
  z.object({
    method: z.literal('observed_flow'),
    mutates: z.literal(false),
    possibleBlock: LiveBlockedReasonSchema.optional(),
  }).strict(),
])

export const LiveVerificationFlowSchema = z.object({
  evalId: z.string().uuid(),
  title: z.string(),
  outcome: z.enum(['passed', 'failed', 'blocked']),
  detail: z.string().trim().min(1).max(4000),
  reason: LiveBlockedReasonSchema.optional(),
})

export const LiveVerificationCheckSchema = z.object({
  expectedDeployedSha: DeliveryShaSchema.optional(),
  observations: LiveVerificationFlowSchema.omit({ title: true }).array().max(100).optional(),
}).strict()

export const LiveVerificationStateSchema = z.enum(['target_required', 'awaiting_deployment', 'awaiting_verification', 'failed', 'blocked', 'verified'])
export type LiveVerificationState = z.infer<typeof LiveVerificationStateSchema>

export const LiveVerificationProofSchema = z.object({
  state: z.enum(['awaiting_deployment', 'awaiting_verification', 'failed', 'blocked', 'verified']),
  projectId: z.string().uuid(),
  workId: z.string().uuid().optional(),
  mergeAttestationId: z.string().uuid().optional(),
  mergeConfirmation: z.enum(['host_confirmed', 'not_confirmed']).optional(),
  targetRevision: z.number().int().nonnegative(),
  evalRevision: z.number().int().nonnegative(),
  mergedSha: DeliveryShaSchema,
  deployedSha: DeliveryShaSchema.optional(),
  unexpectedDeployedSha: DeliveryShaSchema.optional(),
  deploymentIssue: z.enum(['revision_unavailable', 'revision_mismatch']).optional(),
  standaloneProbeAt: z.string().datetime().optional(),
  environment: LiveVerificationUrlSchema.optional(),
  observedAt: z.string().datetime().optional(),
  retest: z.literal(true).optional(),
  tester: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('user'), userId: z.string().uuid() }),
    z.object({ kind: z.literal('agent'), agentId: z.string().uuid(), runId: z.string().uuid() }),
  ]).optional(),
  flows: LiveVerificationFlowSchema.array().max(100).default([]),
})

export type LiveVerificationEval = z.infer<typeof LiveVerificationEvalSchema>
export type LiveVerificationTarget = z.infer<typeof LiveVerificationTargetSchema>
export type LiveVerificationProof = z.infer<typeof LiveVerificationProofSchema>
export type LiveVerificationFlow = z.infer<typeof LiveVerificationFlowSchema>
