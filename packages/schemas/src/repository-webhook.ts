import { z } from 'zod'

export const RepositoryProviderSchema = z.enum(['github', 'forgejo'])
export const RepositorySignalSchema = z.enum(['comments', 'reviews', 'checks'])
export type RepositorySignal = z.infer<typeof RepositorySignalSchema>
export const REPOSITORY_SIGNALS = RepositorySignalSchema.options

export const RepositorySetupSchema = z.object({
  provider: RepositoryProviderSchema,
  host: z.string().max(253).regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::[1-9]\d{0,4})?$/),
  repository: z.string().max(220).regex(/^[\w-]+\/[\w-][\w.-]*$/),
  pr: z.number().int().positive().safe(),
  ticketId: z.string().uuid(),
  executorId: z.string().uuid().optional(),
  action: z.enum(['connect', 'repair', 'rotate']).default('connect'),
}).strict()
export type RepositorySetup = z.infer<typeof RepositorySetupSchema>

export const RepositoryIdentitySchema = z.object({
  repositoryId: z.string().regex(/^[1-9]\d{0,19}$/),
  actor: z.string().regex(/^[\w.-]{1,128}$/),
  base: z.string().min(1).max(255).regex(/^[^\s\x00-\x1f\x7f]+$/),
  head: z.string().regex(/^[a-f0-9]{40,64}$/),
  readable: z.array(RepositorySignalSchema).max(3),
}).strict()

// The previous callback stays pinned until an acknowledged install. An
// interrupted write may already have put one of these exact URLs on the host.
export const RepositoryInstallSchema = z.object({
  action: RepositorySetupSchema.shape.action,
  target: z.string().uuid(),
  interrupted: z.array(z.string().uuid()).max(16).optional(),
  // A retry started before this deadline must leave confirmation to a later read.
  reconcileUntil: z.number().int().positive().optional(),
}).strict()
export type RepositoryInstall = z.infer<typeof RepositoryInstallSchema>

// During a rotation only, keep both values in the existing private secret
// column. Public configuration stores callback identities, never credentials.
// The selected key replaces this envelope after confirmed host readback.
const rotation = z.object({
  confirmed: z.string().regex(/^[a-f0-9]{64}$/),
  proposed: z.string().regex(/^[a-f0-9]{64}$/),
  target: z.string().uuid(),
}).strict()
export const readRepositoryRotation = (stored: string) => {
  if (!stored.startsWith('{')) return null
  try { return rotation.parse(JSON.parse(stored)) }
  catch { throw new Error('Invalid repository signing state') }
}

export const FORGEJO_ACTION_EVENTS = ['action_run_failure', 'action_run_success', 'action_run_recover'] as const

// Forgejo v15's test endpoint resolves a Git revision and signs its literal
// spelling as payload.ref. Both ^0 and ~0 select the same commit. Encode a
// one-use challenge without creating a ref or changing repository contents.
export const forgejoTestRef = (generation: string): string =>
  'HEAD' + [...generation.replaceAll('-', '')].map(digit =>
    parseInt(digit, 16).toString(2).padStart(4, '0').replace(/[01]/g, bit => bit === '0' ? '~0' : '^0')).join('')

// Only trusted setup writes this record. No CLI credential or machine lease survives setup.
export const RepositorySourceSchema = RepositorySetupSchema.omit({ action: true, executorId: true })
  .merge(RepositoryIdentitySchema).extend({
    projectId: z.string().uuid(),
    teamId: z.string().uuid(),
    generation: z.string().uuid(),
    callbackId: z.string().uuid().optional(),
    callbackOrigin: z.string().url().optional(),
    proofCallbackId: z.string().uuid().optional(),
    pendingInstall: RepositoryInstallSchema.optional(),
    recoveryIds: z.array(z.string().uuid()).max(16).optional(),
    proofHookId: z.string().regex(/^[1-9]\d{0,19}$/).optional(),
    proofGeneration: z.string().uuid().optional(),
    hookId: z.string().regex(/^[1-9]\d{0,19}$/).optional(),
    subscribed: z.array(RepositorySignalSchema).max(3),
    observed: z.array(RepositorySignalSchema).max(3),
    proof: z.string().max(128).optional(),
    testing: z.boolean(),
    setupUntil: z.number().optional(),
  }).strict()
export type RepositorySource = z.infer<typeof RepositorySourceSchema>
export const readRepositorySource = (config: unknown): RepositorySource | null => {
  const parsed = z.object({ repositorySource: RepositorySourceSchema }).safeParse(config)
  return parsed.success ? parsed.data.repositorySource : null
}
export const repositoryVerified = (source: RepositorySource): boolean =>
  Boolean(source.hookId && source.subscribed.length && source.proof && source.proofGeneration === source.generation
    && (source.provider !== 'github' || source.proofHookId === source.hookId)
    && !source.pendingInstall && !source.setupUntil)

export const REPOSITORY_SETUP_SERVER = 'nessie-repository'
export const RepositoryRefusalSchema = z.enum(['rights', 'signIn', 'repository', 'pr', 'conflict', 'uncertain', 'reconciling', 'offline', 'missingCli'])
export const RepositoryReplySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('refused'), reason: RepositoryRefusalSchema }).strict(),
  z.object({ kind: z.literal('inspected'), identity: RepositoryIdentitySchema,
    publicKey: z.string().max(1024) }).strict(),
  z.object({ kind: z.literal('installed'), callbackId: z.string().uuid(), hookId: z.string().regex(/^[1-9]\d{0,19}$/),
    subscribed: z.array(RepositorySignalSchema).max(3) }).strict(),
])
export type RepositoryReply = z.infer<typeof RepositoryReplySchema>
