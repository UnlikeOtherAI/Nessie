import { markMailboxMessagesRead } from '@nessie/agent-mail'
import { MailboxAccessError, mailboxDialOptions, openMailboxEndpoints,
  resolveMailboxForToolCall, type ReachableMailbox } from '@nessie/team-admin'
import { z } from 'zod'

import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { runAgainstMailbox, useMailbox } from './mailbox-tool-access.js'

const UidSchema = z.number().int().min(1).max(0xffffffff)
const MarkReadSchema = z.object({
  connectionId: z.string().uuid().optional(),
  folder: z.string().trim().min(1).max(200).optional(),
  uidValidity: UidSchema,
  uids: z.array(UidSchema).min(1).max(50).refine((uids) => new Set(uids).size === uids.length),
}).strict()

/** Transfer and access setters use the same lock: no stale grant can admit STORE. */
export const admitMailboxMarkRead = async (
  context: BuiltinToolRuntimeContext,
  captured: ReachableMailbox,
  store: () => Promise<void>,
): Promise<void> => context.prisma.$transaction(async (tx) => {
  await tx.$queryRaw`SELECT id FROM mailbox_connections
    WHERE id = ${captured.connection.id}::uuid AND organization_id = ${context.channel.organizationId}::uuid FOR UPDATE`
  const current = await resolveMailboxForToolCall(tx, {
    agentId: context.agentId, connectionId: captured.connection.id,
    effectiveUserId: resolveEffectiveUserId(context), organizationId: context.channel.organizationId,
    teamId: resolveRunTeamId(context),
  })
  if (current.connection.ownerUserId !== captured.connection.ownerUserId
    || current.connection.ownershipRevision !== captured.connection.ownershipRevision
    || current.basis.scopeType !== captured.basis.scopeType || current.basis.scopeId !== captured.basis.scopeId
    || (current.basis.scopeType === 'team' && current.basis.scopeId !== resolveRunTeamId(context))) {
    throw new MailboxAccessError('MAILBOX_NOT_FOUND', 'That mailbox is no longer one I can use.')
  }
  await store()
}, { timeout: 30_000 })

export const runMailboxMarkReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = MarkReadSchema.parse(input)
  const mailbox = await useMailbox(context, args.connectionId)
  const endpoints = await openMailboxEndpoints(context.prisma, mailbox, resolveWorkerAtRestKeyRing())
  const count = await runAgainstMailbox(context, mailbox, () => markMailboxMessagesRead(
    endpoints, args, mailboxDialOptions(), (store) => admitMailboxMarkRead(context, mailbox, store),
  ))
  return {
    connectorUsage: { calls: 1, connectorType: 'email', operation: 'mark_read',
      target: mailbox.connection.address, unitType: 'messages', units: count },
    inputSummary: `folder=${args.folder || 'INBOX'}; uidValidity=${args.uidValidity}; uids=${args.uids.join(',')}`,
    outputPreview: JSON.stringify({ markedRead: count, uidValidity: args.uidValidity, uids: args.uids }),
    toolName: 'mailbox_mark_read',
  }
}
