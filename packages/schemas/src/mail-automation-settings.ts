import { z } from 'zod'

export const MailAutomationActionSchema = z.union([z.literal('inherit'), z.literal('none'), z.string().uuid()])
export type MailAutomationAction = z.infer<typeof MailAutomationActionSchema>
export const MailAutomationSettingsInputSchema = z.object({
  defaultAction: MailAutomationActionSchema,
  folderActions: z.record(z.string().min(1).max(500), MailAutomationActionSchema),
}).strict()
export const MailAutomationTeamSettingsSchema = MailAutomationSettingsInputSchema.extend({
  routingTriggerIds: z.record(z.string().uuid(), z.string().uuid()).default({}),
})
export const MailAutomationStoredSettingsSchema = z.object({
  version: z.literal(1), teams: z.record(z.string().uuid(), MailAutomationTeamSettingsSchema),
}).strict()
export const MailAutomationSettingsSchema = MailAutomationSettingsInputSchema.extend({
  canManage: z.boolean(),
  folders: z.array(z.object({ id: z.string().min(1), name: z.string().min(1), excluded: z.boolean() })),
  agents: z.array(z.object({ id: z.string().uuid(), name: z.string().min(1) })),
})
export type MailAutomationSettings = z.infer<typeof MailAutomationSettingsSchema>

export const mailAutomationTeamSettings = (stored: unknown, teamId: string) => {
  const parsed = MailAutomationStoredSettingsSchema.safeParse(stored)
  return parsed.success ? parsed.data.teams[teamId] : undefined
}

/** Structural placement only. No content or user intent is classified here. */
export const resolveMailAutomationAction = (
  stored: unknown, teamId: string, folderIds: readonly string[],
  placement: { automationExcluded?: boolean } = {},
): MailAutomationAction => {
  const settings = mailAutomationTeamSettings(stored, teamId)
  const explicit = folderIds.flatMap((id) => {
    const action = settings?.folderActions[id]
    return action === undefined ? [] : [action]
  })
  if (explicit.includes('none')) return 'none'
  const agents = [...new Set(explicit.filter((action) => action !== 'inherit'))]
  // Different Gmail labels cannot race to choose a destination.
  if (agents.length > 1) return 'none'
  if (agents[0]) return agents[0]
  // Excluded provider folders have a fail-closed default even when the whole
  // mailbox has an agent. Only an explicit folder-agent override admits them.
  if (placement.automationExcluded) return 'none'
  return settings?.defaultAction ?? 'inherit'
}
