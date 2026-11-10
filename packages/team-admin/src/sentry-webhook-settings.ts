import type { PrismaClient } from '@prisma/client'
import { SentryWebhookSettingsSchema, type AuthorizedActionContext, type SentryWebhookSettings } from '@nessie/schemas'
import { canActorEditProjectBoards } from './resource-authority.js'
import { planTaskHierarchy } from './task-hierarchy.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'

const refuse = (path: string, reason: string): never => {
  throw new TriggerConfigRefusalError([{ path, reason }])
}

/** Both trigger writers use this before saving a Sentry destination or enabling it. */
export const validateSentryWebhookSettings = async (
  prisma: PrismaClient,
  input: { config: Record<string, unknown>; actorContext?: AuthorizedActionContext; signingSecret?: string | null },
): Promise<SentryWebhookSettings | null> => {
  if (!Object.hasOwn(input.config, 'sentry')) return null
  const parsed = SentryWebhookSettingsSchema.safeParse(input.config.sentry)
  if (!parsed.success) return refuse('sentry', 'Choose a Sentry organisation, board, Bug type and one epic for each Sentry project.')
  const settings = parsed.data
  if (input.config.prompt !== undefined) refuse('prompt', 'Sentry analysis uses the signed issue payload and the agent instructions.')
  if (!input.signingSecret) refuse('webhookSigningSecret', 'Add the client secret from the Sentry internal integration.')
  if (!input.actorContext || !await canActorEditProjectBoards(prisma, input.actorContext, settings.projectId)) {
    refuse('sentry.projectId', 'Choose a project you may change in the selected team.')
  }
  const board = await prisma.board.findFirst({ where: { id: settings.boardId, projectId: settings.projectId,
    archivedAt: null, managedSourceId: null }, select: { id: true } })
  if (!board) refuse('sentry.boardId', 'Choose an active native board in this project.')
  const bug = await prisma.taskType.findFirst({ where: { id: settings.bugTypeId, boardId: settings.boardId,
    role: 'standard' }, select: { id: true } })
  if (!bug) refuse('sentry.bugTypeId', 'Choose a standard ticket type from this board.')
  for (const route of settings.routes) {
    const planned = await planTaskHierarchy(prisma, {
      id: null, organizationId: input.actorContext!.tenant.organizationId,
      projectId: settings.projectId, boardId: settings.boardId,
      typeId: null, parentTaskId: null, iterationId: null,
    }, { typeId: settings.bugTypeId, parentTaskId: route.epicId, iterationId: null }, 'refuse')
    if ('error' in planned) refuse('sentry.routes', 'Each destination must be an open epic on the chosen board.')
  }
  return settings
}
