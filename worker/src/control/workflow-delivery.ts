import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { ensurePersonalAssistantHomeInTransaction, workflowViewer } from '@nessie/team-admin'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { persistScheduledAgentMessage } from './scheduled-message.js'

/** One stable delivery per visit. A repair returns with a new loop iteration.
 * A re-dispatch after waiting for another branch reuses the original delivery. */
export function workflowDeliveryId(runId: string, path: string[], loops: Record<string, number>, purpose: string) {
  const hash = createHash('sha256').update(JSON.stringify([runId, path, Object.entries(loops).sort(), purpose])).digest('hex')
  return [hash.slice(0, 8), hash.slice(8, 12), '5' + hash.slice(13, 16), '8' + hash.slice(17, 20), hash.slice(20, 32)].join('-')
}

export async function workflowOwnerNotice(db: PrismaClient, actor: AuthorizedActionContext, input: {
  runId: string; nodeId: string; messageId: string; body: string; projectIds: string[]
  purpose: 'approval' | 'notify'; installationId: string; version: number
}) {
  const { userId, teamId, organizationId } = workflowViewer(actor)
  return db.$transaction(async tx => {
    const { messageId, runId, nodeId, purpose, installationId, version } = input
    const [live] = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM workflow_runs_v2 r JOIN workflow_installations_v2 i ON i.id = r.installation_id
      WHERE r.id = ${runId}::uuid AND r.version = ${version} AND r.status = 'running'
        AND r.delegated_actor_id = ${userId}::uuid AND i.revoked_at IS NULL AND i.id = ${installationId}::uuid
        AND (r.event = 'manual' OR (r.grant_id = i.grant_id AND i.responsible_actor_id = r.delegated_actor_id))
      FOR SHARE OF i,r`
    if (!live || (await consumeActorHumanAuthority(tx, actor)).status !== 'allowed')
      throw new Error('WORKFLOW_GRANT_REQUIRED')
    const agent = await tx.agent.findFirst({ where: {
      organizationId, agentKind: 'personal_assistant', systemManaged: true, deletedAt: null,
    }, select: { id: true } })
    if (!agent) return null
    const home = await ensurePersonalAssistantHomeInTransaction(tx, { organizationId, teamId, userId, agentId: agent.id })
    if (!await tx.channel.count({ where: { id: home.channelId, members: { some: { userId }, every: { userId } } } }))
      throw new Error('PRIVATE_DESTINATION_REQUIRED')
    const receipt = await tx.message.findUnique({ where: { id: messageId }, select: { threadId: true } })
    if (receipt && receipt.threadId !== home.threadId) throw new Error('WORKFLOW_RECEIPT_CONFLICT')
    if (!receipt) {
      const metadata: Prisma.InputJsonObject = { workflow: { runId, nodeId, purpose } }
      const href = '/admin/automations/workflows/designer?schema=2&run=' + runId
      const content = purpose === 'approval'
        ? '[' + input.body.replace(/[\\[\]()<>\r\n]/g, ' ') + '](' + href + ')' : input.body
      await persistScheduledAgentMessage(tx, { ...home, agentId: agent.id, messageId, organizationId, metadata,
        message: { content, privateSources: [], basis: [{ scopeType: 'user', scopeId: userId },
          ...input.projectIds.map(scopeId => ({ scopeId, scopeType: 'project' as const }))] } })
    }
    return { ...home, messageId }
  })
}
