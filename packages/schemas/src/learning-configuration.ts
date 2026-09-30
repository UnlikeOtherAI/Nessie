import { z } from 'zod'

export const LearningConfigurationQuerySchema = z.object({
  scope: z.enum(['personal', 'shared']).default('personal'),
  teamId: z.string().uuid().optional(),
}).strict().refine(value => value.scope !== 'shared' || Boolean(value.teamId), 'Shared memory requires a team.')
export const LearningConfigurationBodySchema = z.object({
  scope: z.enum(['personal', 'shared']), teamId: z.string().uuid().nullable(),
  mode: z.enum(['legacy', 'remember', 'disabled']), processorId: z.literal('jina').nullable(),
}).strict().refine(value => value.scope === 'personal' ? value.teamId === null : value.teamId !== null,
  'Memory owner and scope must agree.')
export const LearningConfigurationResponseSchema = z.object({
  configuration: LearningConfigurationBodySchema,
  canManage: z.boolean(), identityReady: z.boolean(), externalTeamId: z.string().nullable(),
}).strict()
export type LearningConfiguration = z.infer<typeof LearningConfigurationBodySchema>
export type LearningConfigurationResponse = z.infer<typeof LearningConfigurationResponseSchema>
export const LearningEditBodySchema = z.object({
  expectedRevisionId: z.string().min(1).max(512), markdown: z.string().min(1).max(100_000),
  requestId: z.string().uuid(),
}).strict()

export const LearningConnectionResponseSchema = z.object({
  ready: z.literal(true), checkedAt: z.string().datetime(),
}).strict()
