import { z } from 'zod'
import { CrmWriteScopeSchema } from './comms-crm-records.js'

export const CrmWatchLevelSchema = z.enum(['any', 'structure', 'significant', 'custom'])
const config = {
  enabled: z.boolean(),
  level: CrmWatchLevelSchema,
  criteria: z.string().trim().max(2000),
  target: z.enum(['me', 'agent']),
  agentId: z.string().uuid().nullable(),
}
const ConfigFieldsSchema = z.object(config).strict()
const validateConfig = (value: z.infer<typeof ConfigFieldsSchema>, ctx: z.RefinementCtx) => {
  if (value.level === 'custom' && !value.criteria)
    ctx.addIssue({ code: 'custom', path: ['criteria'], message: 'Describe the changes to watch.' })
  if ((value.target === 'me' && value.agentId) || (value.enabled && value.target === 'agent' && !value.agentId))
    ctx.addIssue({ code: 'custom', path: ['agentId'], message: 'Choose the agent to notify.' })
}
export const CrmWatchConfigSchema = ConfigFieldsSchema.superRefine(validateConfig)
export const CrmWatchWriteSchema = CrmWriteScopeSchema.partial().extend({ ...config,
  objectId: z.string().uuid(),
  expectedRevision: z.number().int().nonnegative().nullable(),
}).strict().superRefine((value, ctx) => {
  validateConfig(value, ctx)
  if (value.enabled) for (const key of ['authorityVersion', 'schemaVersion'] as const)
    if (value[key] === undefined) ctx.addIssue({ code: 'custom', path: [key], message: 'Reload the record.' })
})
export const CrmRecordWatchSchema = z.object({
  ...config,
  id: z.string().uuid(), objectId: z.string().min(1), revision: z.number().int().nonnegative(),
  health: z.enum(['ok', 'unavailable', 'needs_sign_in', 'agent_unavailable', 'criteria_unavailable']),
  checkedAt: z.string().datetime({ offset: true }).nullable(),
  matchedAt: z.string().datetime({ offset: true }).nullable(),
})
export const CrmRecordWatchResponseSchema = z.object({ watch: CrmRecordWatchSchema.nullable() })

/** DeepCRM's factual event wire format. Values are transient and policy-redacted upstream. */
export const CrmWatchEventSchema = z.object({
  id: z.string().uuid(), seq: z.string().regex(/^\d+$/u), group_id: z.string().uuid().nullable(),
  kind: z.enum(['create', 'set', 'unset', 'link', 'unlink', 'delete', 'restore', 'merge', 'unmerge', 'erase', 'schema']),
  attribute: z.string().nullable(), relation_type: z.string().nullable(),
  record: z.object({ id: z.string().uuid(), object_type: z.string(), display_name: z.string() }).nullable(),
  occurred_at: z.string().datetime({ offset: true }),
  old_value: z.unknown().optional(), new_value: z.unknown().optional(),
})
export const CrmWatchFeedSchema = z.object({
  changes: z.array(CrmWatchEventSchema).max(200),
  next_cursor: z.string().regex(/^\d+$/u), has_more: z.boolean(),
})
export type CrmWatchConfig = z.infer<typeof CrmWatchConfigSchema>
export type CrmWatchEvent = z.infer<typeof CrmWatchEventSchema>
export type CrmRecordWatch = z.infer<typeof CrmRecordWatchSchema>
