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

// Only trusted setup writes this record. No CLI credential or machine lease survives setup.
export const RepositorySourceSchema = RepositorySetupSchema.omit({ action: true, executorId: true })
  .merge(RepositoryIdentitySchema).extend({
    projectId: z.string().uuid(),
    teamId: z.string().uuid(),
    generation: z.string().uuid(),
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
  Boolean(source.hookId && source.subscribed.length && source.proof && !source.setupUntil)

export const REPOSITORY_SETUP_SERVER = 'nessie-repository'
export const RepositoryRefusalSchema = z.enum(['rights', 'signIn', 'repository', 'pr', 'conflict', 'uncertain', 'offline'])
export const RepositoryReplySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('refused'), reason: RepositoryRefusalSchema }).strict(),
  z.object({ kind: z.literal('inspected'), identity: RepositoryIdentitySchema,
    publicKey: z.string().max(1024) }).strict(),
  z.object({ kind: z.literal('installed'), hookId: z.string().regex(/^[1-9]\d{0,19}$/),
    subscribed: z.array(RepositorySignalSchema).max(3) }).strict(),
])
export type RepositoryReply = z.infer<typeof RepositoryReplySchema>
