import { z } from 'zod'

/** Public identity contains no endpoint, host path, launch command or credential. */
export const BrowserTargetReferenceSchema = z.discriminatedUnion('provider', [
  z.object({ provider: z.literal('kelpie'), installationId: z.string().uuid() }).strict(),
  z.object({ provider: z.literal('executor'), executorId: z.string().uuid(),
    handle: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(40) }).strict(),
])
export type BrowserTargetReference = z.infer<typeof BrowserTargetReferenceSchema>
export const BrowserMcpAuthoritySchema = z.object({
  actorUserId: z.string().uuid(), agentId: z.string().uuid(), threadId: z.string().uuid(),
}).strict()
export type BrowserMcpAuthority = z.infer<typeof BrowserMcpAuthoritySchema>

export const ExecutorBrowserTargetFactsSchema = z.object({
  handle: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(40),
  label: z.string().trim().min(1).max(120),
  mode: z.enum(['managed', 'playwright', 'cdp']),
  engine: z.enum(['chrome', 'msedge', 'chromium', 'firefox', 'webkit']),
  localExtraction: z.literal(false),
}).strict().refine(value => value.mode !== 'cdp' || ['chrome', 'msedge', 'chromium'].includes(value.engine),
  'CDP supports Chromium browsers only.')
export type ExecutorBrowserTargetFacts = z.infer<typeof ExecutorBrowserTargetFactsSchema>
export const ExecutorBrowserTargetsSchema = z.array(ExecutorBrowserTargetFactsSchema).max(8)
  .refine(targets => new Set(targets.map(value => value.handle)).size === targets.length,
    'Each browser handle is configured once.')

export const BrowserTargetSchema = z.object({
  reference: BrowserTargetReferenceSchema, label: z.string().max(120),
  computerLabel: z.string().max(120).optional(),
  deviceId: z.string().uuid().optional(), platform: z.string().max(40).optional(),
  status: z.enum(['ready', 'configured', 'offline', 'paused', 'signed_out', 'revoked', 'unavailable']),
  usable: z.boolean(), reason: z.enum(['agent_access', 'offline', 'not_ready', 'not_installed']).optional(),
  modelReady: z.boolean(), modelInstalled: z.boolean(),
}).strict()
export type BrowserTarget = z.infer<typeof BrowserTargetSchema>

export const browserTargetKey = (target: BrowserTargetReference): string => target.provider === 'kelpie'
  ? `kelpie:${target.installationId}` : `executor:${target.executorId}:${target.handle}`
