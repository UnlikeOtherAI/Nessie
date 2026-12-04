import { z } from 'zod'

export const MailAutomationActionSchema = z.union([z.literal('inherit'), z.literal('none'), z.string().uuid()])
export type MailAutomationAction = z.infer<typeof MailAutomationActionSchema>
export const MailAutomationDefaultActionSchema = z.union([z.literal('none'), z.string().uuid()])
export const MailAutomationSettingsInputSchema = z.object({
  defaultAction: MailAutomationDefaultActionSchema,
  inboxAgentIds: z.array(z.string().uuid()).max(20).optional(),
  folderActions: z.record(z.string().min(1).max(500), MailAutomationActionSchema),
}).strict()
export const MailAutomationTeamSettingsSchema = MailAutomationSettingsInputSchema.extend({
  // Older stored root inheritance has no parent. Read it as the canonical no-action value.
  defaultAction: MailAutomationActionSchema.transform((action) => action === 'inherit' ? 'none' as const : action),
  routingTriggerIds: z.record(z.string().uuid(), z.string().uuid()).default({}),
  inboxFolderId: z.string().min(1).optional(),
})
export const MailAutomationStoredSettingsSchema = z.object({
  version: z.literal(1), teams: z.record(z.string().uuid(), MailAutomationTeamSettingsSchema),
}).strict()
export const MailAutomationSettingsSchema = MailAutomationSettingsInputSchema.extend({
  canManage: z.boolean(),
  inboxFolderId: z.string().min(1).optional(),
  readerStates: z.record(z.string().uuid(), z.object({
    name: z.string(), triggerId: z.string().uuid().optional(),
    status: z.enum(['active', 'paused', 'error', 'needs_reauthorization', 'removed']),
  })).optional(),
  clientsResponder: z.object({ agentId: z.string().uuid(), name: z.string().min(1),
    mode: z.enum(['draft', 'auto']), settingsUrl: z.string().min(1) }).optional(),
  folders: z.array(z.object({
    id: z.string().min(1), name: z.string().min(1), excluded: z.boolean(), inbox: z.boolean().optional(),
  })),
  agents: z.array(z.object({ id: z.string().uuid(), name: z.string().min(1) })),
})
export type MailAutomationSettings = z.infer<typeof MailAutomationSettingsSchema>

export const mailAutomationTeamSettings = (stored: unknown, teamId: string) => {
  const parsed = MailAutomationStoredSettingsSchema.safeParse(stored)
  return parsed.success ? parsed.data.teams[teamId] : undefined
}

const containsInbox = (folderIds: readonly string[], inboxFolderId?: string) =>
  inboxFolderId === undefined ? folderIds.some(id => id.toUpperCase() === 'INBOX') : folderIds.includes(inboxFolderId)

/** Structural placement only. No content or user intent is classified here. */
export const resolveMailAutomationAction = (
  stored: unknown, teamId: string, folderIds: readonly string[],
  placement: { automationExcluded?: boolean; excludedFolderIds?: readonly string[]; inboxFolderId?: string } = {},
): MailAutomationAction => {
  const settings = mailAutomationTeamSettings(stored, teamId)
  const explicit = folderIds.flatMap((id) => {
    const action = settings?.folderActions[id]
    return action === undefined ? [] : [action]
  })
  if (explicit.includes('none')) return 'none'
  if (placement.automationExcluded) {
    // A normal Gmail label cannot authorize another label's excluded placement.
    // Singleton IMAP/Graph placement is unambiguous; unknown multi-label placement denies.
    const excluded = placement.excludedFolderIds ?? (folderIds.length === 1 ? folderIds : [])
    if (!excluded.length || excluded.some((id) => !folderIds.includes(id))) return 'none'
    for (const id of excluded) {
      const action = settings?.folderActions[id]
      if (!action || action === 'none' || (action === 'inherit'
        && (!settings || settings.defaultAction === 'none'))) return 'none'
    }
  }
  const agents = [...new Set(explicit.filter((action) => action !== 'inherit'))]
  // Different Gmail labels cannot race to choose a destination.
  if (agents.length > 1) return 'none'
  if (agents[0]) return agents[0]
  const inboxReader = settings?.inboxAgentIds?.[0]
  if (!placement.automationExcluded && containsInbox(folderIds, placement.inboxFolderId) && inboxReader) {
    return inboxReader
  }
  return settings?.defaultAction ?? 'none'
}


export const resolveMailAutomationRecipients = (
  stored: unknown, teamId: string, folderIds: readonly string[],
  placement: Parameters<typeof resolveMailAutomationAction>[3] = {},
): string[] => {
  const action = resolveMailAutomationAction(stored, teamId, folderIds, placement)
  if (action === 'none' || action === 'inherit') return []
  const settings = mailAutomationTeamSettings(stored, teamId)
  const explicit = folderIds.some(id => {
    const choice = settings?.folderActions[id]
    return choice !== undefined && choice !== 'inherit'
  })
  const inboxReaders = settings?.inboxAgentIds
  const useInboxReaders = !explicit && !placement.automationExcluded
    && containsInbox(folderIds, placement.inboxFolderId)
  if (useInboxReaders && inboxReaders?.length) {
    return [...new Set(inboxReaders)]
  }
  return [action]
}

/** Clients has its own explicit responder choice. Generic readers take precedence, never duplicate it. */
export const clientsResponderOwnsMailArrival = (
  stored: unknown, teamId: string, folderId: string, responderId: string, automationExcluded = false,
): boolean => {
  const action = resolveMailAutomationAction(stored, teamId, [folderId], { automationExcluded })
  if (action === 'none') return !automationExcluded && folderId.toUpperCase() === 'INBOX'
  return action === responderId && !mailAutomationTeamSettings(stored, teamId)?.routingTriggerIds[action]
}
