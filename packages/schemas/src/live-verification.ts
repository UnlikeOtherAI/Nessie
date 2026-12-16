import { z } from 'zod'

export const DeliveryShaSchema = z.string().regex(/^[a-f0-9]{40}$/u)

export const LiveVerificationUrlSchema = z.string().trim().max(2048).url().refine(value => {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
}, 'Use an HTTPS address without credentials, query parameters or a fragment.').transform(value => value.replace(/\/$/u, ''))

export const LiveVerificationTargetSchema = z.object({
  url: LiveVerificationUrlSchema,
  sandbox: z.object({ projectId: z.string().uuid(), boardId: z.string().uuid() }).strict().optional(),
}).strict()

export const LiveBlockedReasonSchema = z.enum(['human_click', 'hardware', 'external_credential'])

const probeOnlyPaths = new Set(['/health', '/health/ready', '/api/health', '/api/health/ready', '/api/version'])

const isFeaturePath = (path: string) => {
  const parsed = URL.parse(path, 'https://nessie.invalid')
  if (!parsed) return false
  try {
    return !probeOnlyPaths.has(decodeURIComponent(parsed.pathname).replace(/\/+$/u, ''))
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
    expectedText: z.string().min(1).max(2000),
  }).strict(),
  z.object({ method: z.literal('sandbox_ticket') }).strict(),
  z.object({
    method: z.literal('observed_flow'),
    mutates: z.boolean(),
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

export const LiveVerificationStateSchema = z.enum(['target_required', 'awaiting_deployment', 'awaiting_verification', 'failed', 'blocked', 'verified'])
export type LiveVerificationState = z.infer<typeof LiveVerificationStateSchema>

export const LiveVerificationProofSchema = z.object({
  state: z.enum(['awaiting_deployment', 'awaiting_verification', 'failed', 'blocked', 'verified']),
  projectId: z.string().uuid(),
  workId: z.string().uuid(),
  targetRevision: z.number().int().nonnegative(),
  evalRevision: z.number().int().nonnegative(),
  mergedSha: DeliveryShaSchema,
  deployedSha: DeliveryShaSchema.optional(),
  environment: LiveVerificationUrlSchema.optional(),
  observedAt: z.string().datetime().optional(),
  flows: LiveVerificationFlowSchema.array().max(100).default([]),
})

export type LiveVerificationEval = z.infer<typeof LiveVerificationEvalSchema>
export type LiveVerificationTarget = z.infer<typeof LiveVerificationTargetSchema>
export type LiveVerificationProof = z.infer<typeof LiveVerificationProofSchema>
export type LiveVerificationFlow = z.infer<typeof LiveVerificationFlowSchema>
