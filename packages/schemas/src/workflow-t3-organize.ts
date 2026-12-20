import { z } from 'zod'
import { isT3GroupAction, T3ThreadOrganizeSchema } from './dev-machines.js'

export const isWorkflowT3Organize = (tool: string) => tool === 'dev_thread_organize' || tool === 'dev_thread_group'
const target = z.object({
  target: z.enum(['current', 'superseded']).optional(),
  sessionId: z.string().uuid().or(z.string().trim().regex(/^\{\{[^{}]+\}\}$/u)).optional(),
  snoozeMinutes: z.number().int().min(1).max(30 * 24 * 60).optional(),
}).passthrough()

/** Validate saved graphs and freshly resolved arguments through one strict action schema. */
export function workflowT3OrganizeArgs(tool: string, raw: unknown, now = Date.now(), legacy = false) {
  const parsed = target.safeParse(raw)
  if (!parsed.success) return null
  const { sessionId, target: selection, snoozeMinutes, ...data } = parsed.data
  if (sessionId && (!legacy || selection)) return null
  if (snoozeMinutes !== undefined) {
    if (data.action !== 'snooze' || data.snoozedUntil !== undefined) return null
    data.snoozedUntil = new Date(now + snoozeMinutes * 60_000).toISOString()
  }
  const input = T3ThreadOrganizeSchema.safeParse(data)
  if (!input.success || isT3GroupAction(input.data.action) !== (tool === 'dev_thread_group')) return null
  if ('retire' in input.data && input.data.retire
    && (!sessionId && selection !== 'superseded' || !['settle', 'archive'].includes(input.data.action))) return null
  return { sessionId, target: selection ?? 'current', input: input.data }
}

const organizeFields = ['action', 'snoozeMinutes', 'snoozedUntil', 'retire', 'group'] as const
export const hasWorkflowT3OrganizeArgs = (args: Record<string, unknown>) =>
  organizeFields.some(key => Object.hasOwn(args, key)) || args.target === 'current' || args.target === 'superseded'
