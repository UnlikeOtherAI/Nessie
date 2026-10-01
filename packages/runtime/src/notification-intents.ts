import type { Prisma } from '@prisma/client'
import { assertExplicitAdmittedTeamTransaction, prepareNotificationIntentsInTransaction,
  bindNotificationEndpointInTransaction, retireNotificationEndpointInTransaction, TeamScopeError,
  getPrismaClient,
  type NotificationIntentInput, type NotificationIntentPreparation, type NotificationEndpointInput,
  type NotificationEndpointBinding, type NotificationEndpointRetirement } from '@nessie/db'
import { z } from 'zod'

import { currentTeamAuthority, freshTeamAuthority } from './team-authority-context.js'

const uuid = z.string().uuid()
const recipients = z.array(uuid).max(100).refine((ids) => new Set(ids).size === ids.length)
const intentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mention'), messageId: uuid, recipientUserIds: recipients }).strict(),
  z.object({ kind: z.literal('announcement'), messageId: uuid, recipientUserIds: recipients }).strict(),
  z.object({ kind: z.literal('approval_requested'), approvalId: uuid, recipientUserIds: recipients }).strict(),
  z.object({ kind: z.literal('knowledge_published'), pageId: uuid, versionId: uuid,
    recipientUserIds: recipients }).strict(),
  z.object({ kind: z.literal('task_assigned'), taskId: uuid, eventKey: z.string().min(1).max(200),
    recipientUserIds: recipients }).strict(),
])
const preparationSchema = z.object({ preparedRecipientUserIds: recipients,
  unavailableRecipientUserIds: recipients }).strict().refine((result) =>
  result.preparedRecipientUserIds.every((id) => !result.unavailableRecipientUserIds.includes(id)))
const endpointSchema = z.object({ endpointKind: z.enum(['native', 'web']), endpointId: uuid }).strict()

/** The native fixed reader derives its locator only from this exact original notification claim. */
export const readOriginalNotificationIntent = async () => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'job_claim' || original.scope.principalKind !== 'user') {
    throw new TeamScopeError()
  }
  const rows = await getPrismaClient().$queryRaw<Array<{ value: unknown }>>`
    SELECT security.original_notification_intent() AS value
  `
  if (rows.length !== 1) throw new TeamScopeError()
  const result = z.object({ intentId: uuid, organizationId: uuid, teamId: uuid, userId: uuid,
    kind: z.enum(['mention', 'announcement', 'approval_requested', 'knowledge_published', 'task_assigned']),
  }).strict().parse(rows[0]!.value)
  if (result.organizationId !== original.scope.organizationId || result.teamId !== original.scope.teamId) {
    throw new TeamScopeError()
  }
  await freshTeamAuthority()
  return Object.freeze(result)
}

/**
 * The supplied transaction is the caller's existing product transaction; the
 * DB boundary uses its privately occupied original unit, never a supplied client.
 * No network await is introduced while the author holds its parent locks.
 */
export const prepareOriginalNotificationIntents = async (
  _tx: Pick<Prisma.TransactionClient, '$queryRaw'>, input: NotificationIntentInput,
): Promise<NotificationIntentPreparation> => {
  assertExplicitAdmittedTeamTransaction()
  const original = currentTeamAuthority()
  if (!original || original.scope.principalKind !== 'user') throw new TeamScopeError()
  const result = preparationSchema.parse(
    await prepareNotificationIntentsInTransaction(original.control, intentSchema.parse(input)),
  )
  return Object.freeze({ preparedRecipientUserIds: Object.freeze(result.preparedRecipientUserIds),
    unavailableRecipientUserIds: Object.freeze(result.unavailableRecipientUserIds) })
}

/** No client lineage or replacement SID can be supplied at the successful registration boundary. */
export const bindOriginalNotificationEndpoint = async (
  _tx: Pick<Prisma.TransactionClient, '$queryRaw'>, input: NotificationEndpointInput,
): Promise<NotificationEndpointBinding> => {
  assertExplicitAdmittedTeamTransaction()
  const original = currentTeamAuthority()
  if (!original || original.scope.principalKind !== 'user' || original.scope.authorityKind !== 'human_session') {
    throw new TeamScopeError()
  }
  return Object.freeze(endpointSchema.extend({ registered: z.literal(true),
    selectionGeneration: z.string().regex(/^[0-9a-f]{64}$/),
    handoffGeneration: z.string().regex(/^\d+$/),
  }).parse(
    await bindNotificationEndpointInTransaction(original.control, endpointSchema.parse(input)),
  ))
}

/** Only an actual own endpoint can receive a newer server tombstone in this original unit. */
export const retireOriginalNotificationEndpoint = async (
  _tx: Pick<Prisma.TransactionClient, '$queryRaw'>, input: NotificationEndpointInput,
): Promise<NotificationEndpointRetirement> => {
  assertExplicitAdmittedTeamTransaction()
  const original = currentTeamAuthority()
  if (!original || original.scope.principalKind !== 'user' || original.scope.authorityKind !== 'human_session') {
    throw new TeamScopeError()
  }
  return Object.freeze(endpointSchema.extend({ retired: z.literal(true),
    pushRegistrationVersion: z.string().regex(/^[1-9]\d*$/),
    selectionGeneration: z.string().regex(/^[0-9a-f]{64}$/),
    handoffGeneration: z.string().regex(/^\d+$/),
  }).parse(await retireNotificationEndpointInTransaction(original.control, endpointSchema.parse(input))))
}
