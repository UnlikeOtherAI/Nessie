import { Prisma, type PrismaClient } from '@prisma/client'
import type { ConnectionContext, sourceFetchJson } from '@nessie/board-sources'
import { TicketChangedStoredConfigSchema } from '@nessie/schemas'
import { checkTicketLiveVerification, boardSourceResultAuthorityFor, consumeBoardSourceResultAuthority, lockTicketForWork, ticketInWorkFlow } from '@nessie/team-admin'
import { applyDeliveryRead, reserveDeliveryRead } from '../run/ticket-work-delivery-observation.js'
import { deliveryReceipt } from '../run/ticket-work-delivery.js'
import { githubDeploymentContainsMerge, PR_URL, readTicketPullRequest, repositorySource } from '../run/ticket-work-github-read.js'
import { consumeTicketWorkOwner, prepareTicketWorkOwner } from './ticket-work-owner.js'
import type { BoardSourceSyncDeps } from './board-source-sync.js'

type Source = { id: string; organizationId: string; projectId: string; connectionId: string; containerKey: string }

/** Poll previously bound PRs even after the coding session or originating run stops.
 * The source sync is already scheduled. Rotate a bounded batch so an inaccessible
 * PR cannot monopolize it. Each result is accepted under the same grant epoch.
 */
export const syncTicketMerges = async (
  deps: Pick<BoardSourceSyncDeps, 'prisma' | 'humanAuthority' | 'publicApiUrl'>, source: Source,
  connection: ConnectionContext, readGitHub?: typeof sourceFetchJson,
) => {
  const { prisma } = deps
  const sourceAuthority = boardSourceResultAuthorityFor(connection)
  if (!sourceAuthority || !connection.authorityEpochId || connection.provider !== 'github') return
  const name = source.containerKey.replace(/^repo:/i, '')
  const candidates = await prisma.$transaction(async tx => {
    await consumeBoardSourceResultAuthority(tx, { id: source.id, sourceAuthority })
    const linked = await repositorySource(tx, source, source.organizationId, name)
    if (linked?.id !== source.id || linked.connectionId !== connection.connectionId) return []
    return tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      WITH batch AS (
        SELECT id FROM agent_ticket_work WHERE status = 'active' AND project_id = ${source.projectId}::uuid
          AND organization_id = ${source.organizationId}::uuid
          AND (delivery_receipt ? 'deliveryPolicy' OR delivery_receipt ? 'hold'
            OR EXISTS (SELECT 1 FROM tasks t JOIN projects p ON p.id = t.project_id
              WHERE t.id = agent_ticket_work.task_id AND (t.live_verification_required OR p.live_verification_required)))
          AND starts_with(lower(pull_request_url), lower(${'https://github.com/' + name + '/pull/'}))
          AND (delivery_receipt->'merge' IS NULL
            OR delivery_receipt->'repository'->>'epochId' IS DISTINCT FROM ${connection.authorityEpochId}
            OR delivery_receipt->'repository'->>'sourceId' IS DISTINCT FROM ${source.id}
            OR delivery_receipt->'repository'->>'connectionId' IS DISTINCT FROM ${connection.connectionId}
            OR EXISTS (SELECT 1 FROM tasks t JOIN projects p ON p.id = t.project_id
              WHERE t.id = agent_ticket_work.task_id AND (t.live_verification_required OR p.live_verification_required)
              AND p.live_verification_target IS NOT NULL AND t.status = 'review'
              AND (t.live_verification->>'state' IS DISTINCT FROM 'verified'
                OR t.live_verification->'targetRevision' IS DISTINCT FROM to_jsonb(p.live_verification_target_revision)
                OR t.live_verification->'evalRevision' IS DISTINCT FROM to_jsonb(t.live_verification_revision))))
        ORDER BY delivery_receipt->>'polledAt' NULLS FIRST, id LIMIT 8 FOR UPDATE SKIP LOCKED
      )
      UPDATE agent_ticket_work w SET delivery_receipt = coalesce(delivery_receipt, '{}'::jsonb) || jsonb_build_object('polledAt', now())
      FROM batch WHERE w.id = batch.id RETURNING w.id`)
  })
  for (const { id } of candidates) {
    try {
      await check(id)
    } catch {
      console.warn('[ticket-work] GitHub merge check deferred', id)
    }
  }

  async function check(id: string) {
    const lookup = (db: Prisma.TransactionClient | PrismaClient) => db.agentTicketWork.findFirst({
      where: { id, status: 'active', projectId: source.projectId, organizationId: source.organizationId,
        trigger: { enabled: true, status: 'active', type: 'ticket_changed' }, agent: { deletedAt: null },
        task: { projectId: source.projectId, archivedAt: null, externalLink: null } },
      select: { id: true, startedAt: true, projectId: true, taskId: true, threadId: true, agentId: true,
        task: { select: { assigneeAgentId: true } }, deliveryReceipt: true, pullRequestUrl: true,
        trigger: { select: { id: true, agentId: true, config: true, targetChannelId: true, scopeBoardId: true } } },
    })
    const work = await lookup(prisma)
    const trigger = work?.trigger
    if (!work?.pullRequestUrl || !trigger || trigger.agentId !== work.agentId
      || work.task.assigneeAgentId !== work.agentId
      || source.containerKey.toLowerCase() !== 'repo:' + PR_URL.exec(work.pullRequestUrl)?.[1]?.toLowerCase()) return
    const config = TicketChangedStoredConfigSchema.safeParse(trigger.config)
    if (!config.success || config.data.boardResearch || config.data.boardId !== trigger.scopeBoardId) return
    const owner = await prepareTicketWorkOwner(prisma, { workId: work.id, trigger: { ...trigger, config: config.data,
      organizationId: source.organizationId, agentId: work.agentId } }, deps.humanAuthority)
    const serial = await reserveDeliveryRead(prisma, work.id)
    if (!serial) return
    const result = await readTicketPullRequest(connection, source, { ...work, pullRequestUrl: work.pullRequestUrl },
      deps.publicApiUrl ?? undefined, readGitHub).catch(() => undefined)
    const updated = await prisma.$transaction(async tx => {
      await lockTicketForWork(tx, work.taskId)
      await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${id}::uuid FOR NO KEY UPDATE`
      await consumeBoardSourceResultAuthority(tx, { id: source.id, sourceAuthority })
      const current = await lookup(tx)
      if (!current || current.pullRequestUrl !== work.pullRequestUrl || current.task.assigneeAgentId !== work.agentId
        || current.trigger?.id !== owner.id || current.trigger.agentId !== work.agentId) return
      const config = TicketChangedStoredConfigSchema.safeParse(current.trigger.config)
      if (!config.success || !config.data.boardId || config.data.boardResearch
        || config.data.boardId !== current.trigger.scopeBoardId
        || !await ticketInWorkFlow(tx, { taskId: work.taskId, boardId: config.data.boardId, config: config.data })) {
        return
      }
      const linked = await repositorySource(tx, source, source.organizationId, name)
      if (linked?.id !== source.id || linked.connectionId !== connection.connectionId) return
      const receipt = deliveryReceipt.parse(current.deliveryReceipt ?? {})
      await consumeTicketWorkOwner(tx, owner, work.projectId, work.id)
      return applyDeliveryRead(tx, work, work.agentId, null, receipt, result, serial)
    })
    if (updated && result?.merge) await checkTicketLiveVerification(prisma, {
      taskId: work.taskId, workId: work.id, expectedProjectId: work.projectId,
      includesMerge: (deployed, merged) => githubDeploymentContainsMerge(connection, name, merged, deployed, readGitHub)
        .catch(() => false),
      validateSource: async tx => {
        await consumeBoardSourceResultAuthority(tx, { id: source.id, sourceAuthority })
      },
    })
  }
}
