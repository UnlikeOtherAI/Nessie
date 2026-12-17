import { randomUUID } from 'node:crypto'
import { enqueueQueueJob } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { executeWorkflowBuiltinTool } from '../run/workflow-builtin-tools.js'
import type { ClassifierModelClient, LedgerIdentityService } from '@nessie/runtime'
import {
  buildWorkflowClassifierQuestion, projectWorkflowSource, resolveWorkflowClassifierOutcome,
  workflowClassifierForColumns, WorkflowGraphV2Schema, type AuthorizedActionContext, type WorkflowCursor, type WorkflowTriggerV2,
} from '@nessie/schemas'
import { executeWorkflowAttempt, workflowNotificationAllowed, sanitizeWorkflowData, readWorkflowTicket, workflowViewer, isWorkflowAdmin,
  createProjectTask, canActorEditProjectBoards, WorkflowMoveBlocked, moveProjectTaskToColumn, canModifyProject, findAccessibleTask, resolveTaskHomeBoard } from '@nessie/team-admin'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../run/human-authority.js'
import { resolveWorkflowStepInput } from './workflow-bindings.js'
import { createWorkflowChannelMessage } from './workflow-message-send.js'
import { buildWorkflowClassifierUsage } from './workflow-classify.js'

type Dispatch = WorkerHumanAuthorityDeps & {
  ledgerIdentity: LedgerIdentityService | null
  classifier?: ClassifierModelClient
  workflowRunId: string
  dispatchVersion?: number
  actorContext: AuthorizedActionContext
}

export async function executeWorkflowV2(input: Dispatch) {
  const { prisma, workflowRunId: id, actorContext, dispatchVersion } = input
  const assertAuthority = createWorkerHumanAuthority(input, actorContext)
  const { organizationId, teamId, userId } = workflowViewer(actorContext)
  if (!dispatchVersion) throw new HumanAuthorityDeferredError('denied')
  try {
    await assertAuthority()
    if (!isWorkflowAdmin(actorContext)) throw new HumanAuthorityDeferredError('denied')
  } catch (error) {
    if (!(error instanceof HumanAuthorityDeferredError) || error.authorityStatus !== 'denied') throw error
    await prisma.workflowRunV2.updateMany({
      where: { id, status: { in: ['pending', 'waiting'] }, version: dispatchVersion, delegatedActorId: userId,
        revision: { definition: { organizationId, teamId } } },
      data: { status: 'paused', version: { increment: 1 } },
    })
    return
  }
  const row = await prisma.workflowRunV2.findFirst({
    where: { id, status: { in: ['pending', 'waiting'] }, version: dispatchVersion, delegatedActorId: userId,
      revision: { definition: { organizationId, teamId } } },
    include: { revision: true, units: { select: { id: true } } },
  })
  if (!row) return
  const cursor = row.cursor as unknown as WorkflowCursor
  const graph = WorkflowGraphV2Schema.parse(cursor.plan?.graph ?? row.revision.graph)
  const version = row.version + 1
  const claimed = await prisma.workflowRunV2.updateMany({ where: { id, version: row.version, status: row.status },
    data: { version, status: 'running' } })
  if (!claimed.count) return
  const authorize = async () => {
    await assertAuthority()
    if (!isWorkflowAdmin(actorContext) || workflowViewer(actorContext).teamId !== teamId)
      throw new HumanAuthorityDeferredError('denied')
    const grant = await prisma.workflowInstallationV2.findFirstOrThrow({
      where: { id: row.installationId, revisionId: row.revisionId },
      select: { grantId: true, responsibleActorId: true, revokedAt: true },
    })
    return { ...grant, userId }
  }
  const sources = new Set<string>(cursor.consumedProjectIds)
  let ticketId = row.taskId
  const hydrate = async () => ({
    ...ticketId ? await readWorkflowTicket(prisma, actorContext, ticketId, p => sources.add(p),
      row.units.length === 1 ? row.units[0]?.id : undefined) : {},
    run: { id, workflowRevision: row.revisionId, loops: cursor.loops }, trigger: { ...row.triggerData as Record<string, unknown>, kind: row.event },
  })
  const persist = async () => {
    await prisma.workflowRunV2.update({ where: { id, version, status: 'running' },
      data: { cursor: { ...cursor, consumedProjectIds: [...sources] } as unknown as Prisma.InputJsonValue } })
  }
  try {
    const status = await executeWorkflowAttempt({
      graph, cursor, authorize, hydrate, persist,
      admission: { event: row.event as WorkflowTriggerV2['kind'], delegatedActorId: row.delegatedActorId, grantId: row.grantId ?? undefined },
      perform: async (node, document) => {
        const render = async (text: string) => {
          const value = await resolveWorkflowStepInput(text, {
            workflowBindings: {}, workflowConfig: {}, workflowInput: {}, stepSnapshots: {},
            live: document as Awaited<ReturnType<typeof hydrate>>,
          })
          return typeof value === 'string' ? value : JSON.stringify(value)
        }
        if (node.type === 'board_action' && node.action === 'create_ticket') {
          const board = node.boardId && await prisma.board.findFirst({ where: {
            id: node.boardId, organizationId, archivedAt: null,
          }, select: { projectId: true, id: true } })
          if (!board || sources.size > 0 && !sources.has(board.projectId) || !await canModifyProject(prisma, workflowViewer(actorContext), board.projectId)
            || !await canActorEditProjectBoards(prisma, actorContext, board.projectId))
            return { state: 'failed', outcome: 'board_permission_required' }
          const title = await render(node.titleTemplate!)
          const detail = await render(node.detail ?? '')
          const created = await prisma.$transaction(async tx => {
            const result = await createProjectTask(prisma, { organizationId, projectId: board.projectId,
              boardId: board.id, title, detail, actorContext, createdByUserId: userId, workflowInitiated: true }, tx)
            if ('error' in result) throw new Error(result.error)
            await tx.workflowRunV2.update({ where: { id, version, status: 'running' }, data: { taskId: result.id } })
            return result.id
          })
          ticketId = created
          return { state: 'completed', output: { ticketId } }
        }
        if (node.type === 'tool' && ['web_search', 'web_fetch'].includes(node.tool)) {
          // The public web must never receive a bound private field.
          if (JSON.stringify(node.args).includes('{{')) return { state: 'failed', outcome: 'restricted_source' }
          const result = await executeWorkflowBuiltinTool(node.tool, node.args, {
            actorContext, ledgerIdentity: input.ledgerIdentity, organizationId, prisma,
            workflowInstallationId: row.installationId, workflowRunId: id, workflowStepRunId: randomUUID(),
          })
          return { state: result.success ? 'completed' : 'failed', output: sanitizeWorkflowData(result.output) }
        }
        if (node.type === 'notify') {
          const task = ticketId && await findAccessibleTask(prisma, workflowViewer(actorContext), ticketId)
          if (!task || !task.projectId) return { state: 'waiting', outcome: 'project_required' }
          const channel = await prisma.channel.findFirst({ where: { projectId: task.projectId, organizationId, teamId,
            type: 'standard', visibility: 'public', deletedAt: null, archivedAt: null, systemChannelType: null,
            members: { some: { userId } } }, orderBy: { createdAt: 'asc' }, select: { id: true } })
          if (!channel) return { state: 'waiting', outcome: 'notification_destination_required' }
          // Ticket contents cannot be copied to a broader room.
          if (!workflowNotificationAllowed(node.message))
            return { state: 'failed', outcome: 'restricted_source' }
          const body = await render(node.message)
          const receipt = await prisma.$transaction(tx => createWorkflowChannelMessage(tx, {
            actorContext, channelId: channel.id, body, workflowInstallationId: row.installationId,
            workflowRunId: id, workflowStepRunId: randomUUID(),
          }))
          return { state: 'completed', output: receipt }
        }
        if (node.type === 'classify') {
          if (!input.classifier) return { state: 'failed', outcome: 'classification_unavailable' }
          const { ticket } = document as Awaited<ReturnType<typeof hydrate>>
          const config = workflowClassifierForColumns(node, ticket?.columns ?? [])
          const state = projectWorkflowSource(node.source, document)
          const answer = await input.classifier.classify({
            state, question: buildWorkflowClassifierQuestion(config), timeoutMs: 30000,
            usage: buildWorkflowClassifierUsage({ actorContext, workflowRunId: id, stepRunId: randomUUID() }),
          })
          const output = resolveWorkflowClassifierOutcome(config, answer)
          return { state: 'completed', outcome: output.outcome, output, stopped: config.stopOutcomes?.includes(output.outcome) }
        }
        if (node.type === 'board_action' && node.action === 'move_to_column') {
          const target = cursor.results[node.fromStepId!]?.outcome
          if (!target || target === 'unsure' || !ticketId) return { state: 'skipped' }
          const viewer = workflowViewer(actorContext)
          const task = await findAccessibleTask(prisma, viewer, ticketId)
          if (!task?.projectId || !await canModifyProject(prisma, viewer, task.projectId))
            return { state: 'failed', outcome: 'permission_required' }
          const board = await resolveTaskHomeBoard(prisma, task)
          if (!board || !await prisma.boardColumn.count({ where: { boardId: board.id, id: target, sourceStateRetired: false } }))
            return { state: 'failed', outcome: 'column_changed' }
          await assertAuthority()
          const result = await moveProjectTaskToColumn(prisma, { organizationId, taskId: ticketId,
            columnId: target, actorId: userId, actorContext, workflowMove: {
              overruleUncheckedEvals: node.overruleUncheckedEvals, overruleReason: node.overruleReason,
            } }).catch(error => {
              if (error instanceof WorkflowMoveBlocked) return { error: error.code, uncheckedEvals: error.uncheckedEvals }
              throw error
            })
          return 'error' in result ? { state: 'failed', outcome: result.error, output: result } : { state: 'completed', outcome: target }
        }
        return { state: 'waiting', outcome: node.type }
      },
    })
    await prisma.$transaction(async tx => {
      const updated = await tx.workflowRunV2.update({ where: { id, version, status: 'running' },
        data: { status, version: { increment: 1 } } })
      if (status === 'waiting' && graph.nodes.some(node => node.waitUntil && cursor.results[node.id]?.state === 'waiting'
        && !cursor.results[node.id]?.outcome)) {
        await enqueueQueueJob(tx, { topic: 'workflow.run.execute', delayMs: 60000,
          idempotencyKey: 'workflow-v2:' + id + ':' + updated.version,
          payload: { actorContext, workflowRunId: id, graphVersion: 2, dispatchVersion: updated.version } })
      }
    })
  } catch (error) {
    await prisma.workflowRunV2.updateMany({ where: { id, version, status: 'running' }, data: {
      version: { increment: 1 },
      status: Object.values(cursor.results).some(r => r.state === 'reconciling' || r.state === 'running')
        ? 'reconciling' : 'paused',
    } })
    throw error
  }
}
