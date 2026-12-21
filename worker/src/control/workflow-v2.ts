import { refreshWorkflowStaging } from './workflow-staging.js'
import { dispatchWorkflowT3 } from './workflow-t3.js'
import { dispatchWorkflowAgent } from './workflow-agent.js'
import { workflowDeliveryId, workflowOwnerNotice } from './workflow-delivery.js'
import { randomUUID } from 'node:crypto'
import { enqueueQueueJob } from '@nessie/db'
import type { Prisma } from '@prisma/client'
import { executeWorkflowBuiltinTool } from '../run/workflow-builtin-tools.js'
import type { ClassifierModelClient, LedgerIdentityService } from '@nessie/runtime'
import {
  isWorkflowT3Tool, waitingForEvidence, workflowSteps, buildWorkflowClassifierQuestion, projectWorkflowSource,
  resolveWorkflowClassifierOutcome,
  workflowClassifierForColumns, WorkflowGraphV2Schema, type AuthorizedActionContext,
  type WorkflowCursor, type WorkflowTriggerV2,
} from '@nessie/schemas'
import {
  workflowCommitFailure, workflowFailure, readWorkflowEffect, saveWorkflowEffect,
  workflowDeployments, refreshWorkflowReceipts, workflowAuthority, executeWorkflowAttempt,
  workflowNotificationAllowed, sanitizeWorkflowData, readWorkflowTicket, workflowViewer, isWorkflowAdmin,
  createProjectTask, canActorEditProjectBoards, WorkflowMoveBlocked, moveProjectTaskToColumn, canModifyProject, findAccessibleTask, resolveTaskHomeBoard } from '@nessie/team-admin'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError, type WorkerHumanAuthorityDeps } from '../run/human-authority.js'
import { resolveWorkflowStepInput } from './workflow-bindings.js'
import { createWorkflowChannelMessage } from './workflow-message-send.js'
import { buildWorkflowClassifierUsage } from './workflow-classify.js'

type Dispatch = WorkerHumanAuthorityDeps & {
  ledgerIdentity: LedgerIdentityService | null
  classifier?: ClassifierModelClient
  encryption?: import('@nessie/runtime').EncryptionKeyRingInput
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
    const where = { id, status: { in: ['pending', 'waiting'] }, version: dispatchVersion, delegatedActorId: userId,
      revision: { definition: { organizationId, teamId } } }
    const denied = await prisma.workflowRunV2.findFirst({ where, select: { cursor: true } })
    if (denied) {
      const cursor = denied.cursor as unknown as WorkflowCursor
      cursor.incident = { code: 'AUTHORITY_REVOKED_REAUTHORIZE_INSTALLATION', recovery: 'reauthorize' }
      await prisma.workflowRunV2.updateMany({ where, data: { status: 'paused', version: { increment: 1 },
        cursor: cursor as unknown as Prisma.InputJsonValue } })
    }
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
  const sourceProject = (row.triggerData as { projectId?: string } | null)?.projectId
  if (sourceProject) sources.add(sourceProject)
  let ticketId = row.taskId
  const hydrate = async (unitId?: string) => ({
    ...ticketId ? await readWorkflowTicket(prisma, actorContext, ticketId, p => sources.add(p),
      unitId ?? (row.units.length === 1 ? row.units[0]?.id : undefined)) : {},
    run: { id, workflowRevision: row.revisionId, loops: cursor.loops },
    trigger: { ...row.triggerData as Record<string, unknown>, kind: row.event },
  })
  let saving = Promise.resolve()
  const persist = () => {
    const snapshot = structuredClone({
      ...cursor, consumedProjectIds: [...sources]
    }) as unknown as Prisma.InputJsonValue
    saving = saving.then(async () => {
      await prisma.workflowRunV2.update({ where: { id, version, status: 'running' }, data: { cursor: snapshot } })
    })
    return saving
  }
  try {
    if (sourceProject && !await canModifyProject(prisma, workflowViewer(actorContext), sourceProject))
      throw new HumanAuthorityDeferredError('denied')
    if (row.units.length && (JSON.stringify(graph).includes('current.staging') ||
      graph.edges.some(e => e.requiredState === 'deployed') ||
      [...workflowSteps(graph, cursor).values()].some(({ node }) => node.type === 'subworkflow'))) {
      const grant = await authorize()
      workflowAuthority({ event: row.event as WorkflowTriggerV2['kind'], delegatedActorId: userId,
        grantId: row.grantId ?? undefined }, grant)
      for (const unit of row.units) await refreshWorkflowStaging(prisma, unit.id, id, version)
    }
    if (row.units.length) await refreshWorkflowReceipts(prisma, id, graph, cursor)
    delete cursor.incident
    const status = await executeWorkflowAttempt({
      unitIds: () => row.units.map(u => u.id),
      graph, cursor, authorize, hydrate, persist, revisionId: row.revisionId,
      deployments: async () => workflowDeployments(await prisma.workUnit.findMany({ where: { workflowRunId: id },
        select: { id: true, generation: true, repository: true, pullRequest: true, evidence: true } })),
      resolveSubworkflow: async revisionId =>
        WorkflowGraphV2Schema.parse((await prisma.workflowRevision.findFirstOrThrow({
          where: { id: revisionId, definition: { teamId, organizationId } }, select: { graph: true },
        })).graph),
      admission: { event: row.event as WorkflowTriggerV2['kind'], delegatedActorId: row.delegatedActorId, grantId: row.grantId ?? undefined },
      perform: async (node, document, previous, frame) => {
        const delivery = (purpose: string) => workflowDeliveryId(id, frame.visit, frame.cursor.loops, purpose)
        const operation = delivery('effect')
        if (node.type === 'board_action' || node.type === 'notify') {
          const recorded = await readWorkflowEffect(prisma, id, operation)
          if (recorded) return recorded
          if (node.type === 'board_action' && node.action === 'create_ticket' && ticketId &&
            previous?.recovery === 'verify_original_attempt')
            return { state: 'completed', output: { ticketId } }
        }
        const notice = (purpose: 'approval' | 'notify', body: string) =>
          workflowOwnerNotice(prisma, actorContext, {
            installationId: row.installationId, version, runId: id, nodeId: frame.path.join('/'), body, purpose,
            messageId: delivery(purpose), projectIds: [...sources],
          })
        if (node.type === 'human_approval') {
          if (previous?.output) return previous
          const receipt = await notice('approval', node.question)
          return { state: 'waiting', outcome: previous?.outcome ?? 'human_approval', output: receipt ?? undefined }
        }
        const render = async (text: string, context?: Record<string, unknown>): Promise<string> => {
          if (!context && frame.documents.size > 1 && text.includes('current.')) {
            const values = await Promise.all([...frame.documents.values()].map(doc => render(text, doc)))
            if (values.some(v => v !== values[0])) throw new Error('AMBIGUOUS_WORK_UNIT_FIELD')
            return values[0]!
          }
          const value = await resolveWorkflowStepInput(text, {
            workflowBindings: {}, workflowConfig: {}, workflowInput: {}, stepSnapshots: {},
            live: (context ?? document) as Awaited<ReturnType<typeof hydrate>>,
          })
          return typeof value === 'string' ? value : JSON.stringify(value)
        }
        if (node.type === 't3_session' || node.type === 'tool' && isWorkflowT3Tool(node.tool)) {
          if (!ticketId) return { state: 'failed', outcome: 'ticket_required' }
          const result = await dispatchWorkflowT3({
            db: prisma, actor: actorContext, admission: input.humanAuthorityAdmission, id, version,
            ticketId, node, render, encryption: input.encryption, cursor: frame.cursor, plan: cursor.plan,
            document, documents: frame.documents,
            request: delivery('ticket'), path: frame.path,
            prompts: new Map(await Promise.all([...frame.documents].map(async ([key, doc]) =>
              [key, node.type === 't3_session' ? await render(node.prompt, doc) : ''] as const))),
          })
          if (!row.units.length) row.units = await prisma.workUnit.findMany({
            where: { workflowRunId: id }, select: { id: true }
          })
          return result
        }
        if (node.type === 'agent') return dispatchWorkflowAgent({
          db: prisma, actor: actorContext, node, messageId: delivery('agent'), prompt: await render(node.prompt),
          document, projectIds: [...sources], workflow: { runId: id, version, path: frame.path.join('/') },
        })
        if (node.type === 'board_action' && node.action === 'create_ticket') {
          const board = node.boardId && await prisma.board.findFirst({ where: {
            id: node.boardId, organizationId, archivedAt: null,
          }, select: { projectId: true, id: true } })
          if (!board || sources.size > 0 && !sources.has(board.projectId)
            || !await canModifyProject(prisma, workflowViewer(actorContext), board.projectId)
            || !await canActorEditProjectBoards(prisma, actorContext, board.projectId))
            return { state: 'failed', outcome: 'board_permission_required' }
          const title = await render(node.titleTemplate!)
          const detail = await render(node.detail ?? '')
          const created = await prisma.$transaction(async tx => {
            const result = await createProjectTask(prisma, { organizationId, projectId: board.projectId,
              boardId: board.id, title, detail, assigneeAgentId: node.assigneeAgentId, actorContext,
              createdByUserId: userId, workflowInitiated: true }, tx)
            if ('error' in result) throw new Error(result.error)
            await tx.workflowRunV2.update({ where: { id, version, status: 'running' }, data: { taskId: result.id } })
            await saveWorkflowEffect(tx, id, version, operation, { state: 'completed', output: { ticketId: result.id } })
            return result.id
          }).catch(workflowCommitFailure)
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
          const projectId = task ? task.projectId : sourceProject
          const channel = projectId && await prisma.channel.findFirst({ where: { projectId, organizationId, teamId,
            adminOnlyPosting: false, dashboardId: null,
            type: 'standard', visibility: 'public', deletedAt: null, archivedAt: null, systemChannelType: null,
            members: { some: { userId } } }, orderBy: { createdAt: 'asc' }, select: { id: true } })
          // Ticket contents cannot be copied to a broader room.
          if (!workflowNotificationAllowed(node.message))
            return { state: 'failed', outcome: 'restricted_source' }
          const clearDestinationIssue = () => prisma.workflowInstallationV2.updateMany({
            where: { id: row.installationId, healthIssue: 'destination' }, data: { healthIssue: null },
          })
          const body = await render(node.message)
          if (!channel) {
            const dm = await notice('notify', body)
            if (dm) {
              await clearDestinationIssue()
              return { state: 'completed', output: dm }
            }
            await prisma.workflowInstallationV2.updateMany({ where: { id: row.installationId,
              healthIssue: null }, data: { healthIssue: 'destination' } })
            return { state: 'failed', outcome: 'notification_destination_required', recovery: 'retry' }
          }
          const receipt = await prisma.$transaction(async tx => {
            const message = await createWorkflowChannelMessage(tx, {
              actorContext, channelId: channel.id, body, workflowInstallationId: row.installationId,
              workflowRunId: id, workflowStepRunId: operation,
            })
            await saveWorkflowEffect(tx, id, version, operation, { state: 'completed', output: message })
            return message
          }).catch(workflowCommitFailure)
          await clearDestinationIssue()
          return { state: 'completed', output: receipt }
        }
        if (node.type === 'classify') {
          if (!input.classifier) return { state: 'failed', outcome: 'classification_unavailable' }
          const { ticket } = document as Awaited<ReturnType<typeof hydrate>>
          const config = workflowClassifierForColumns(node, ticket?.columns ?? [])
          // A classifier has one route. Never base it silently on the first PR.
          const projections = [...frame.documents.values()].map(doc => projectWorkflowSource(node.source, doc))
          const state = projections[0]!
          if (projections.some(p => JSON.stringify(p) !== JSON.stringify(state)))
            return { state: 'failed', outcome: 'ambiguous_unit_projection', recovery: 'retry' }
          const answer = await input.classifier.classify({
            state, question: buildWorkflowClassifierQuestion(config), timeoutMs: 30000,
            usage: buildWorkflowClassifierUsage({ actorContext, workflowRunId: id, stepRunId: randomUUID() }),
          })
          const output = resolveWorkflowClassifierOutcome(config, answer)
          return { state: 'completed', outcome: output.outcome, output,
            ...('optionsFrom' in node.config ? { route: output.outcome === 'unsure' ? 'unsure' : 'selected' } : {}),
            stopped: config.stopOutcomes?.includes(output.outcome) }
        }
        if (node.type === 'board_action' && node.action === 'move_to_column') {
          const target = frame.cursor.results[node.fromStepId!]?.outcome
          if (!target || target === 'unsure' || !ticketId) return { state: 'skipped' }
          const viewer = workflowViewer(actorContext)
          const task = await findAccessibleTask(prisma, viewer, ticketId)
          if (!task?.projectId || !await canModifyProject(prisma, viewer, task.projectId))
            return { state: 'failed', outcome: 'permission_required' }
          const board = await resolveTaskHomeBoard(prisma, task)
          if (!board || !await prisma.boardColumn.count({
            where: { boardId: board.id, id: target, sourceStateRetired: false }
          }))
            return { state: 'failed', outcome: 'column_changed' }
          await assertAuthority()
          const result = await moveProjectTaskToColumn(prisma, { organizationId, taskId: ticketId,
            columnId: target, actorId: userId, actorContext, workflowMove: {
              afterMove: tx => saveWorkflowEffect(tx, id, version, operation, { state: 'completed', outcome: target }),
              overruleUncheckedEvals: node.overruleUncheckedEvals, overruleReason: node.overruleReason,
            } }).catch(error => {
              if (error instanceof WorkflowMoveBlocked) return {
                error: error.code, uncheckedEvals: error.uncheckedEvals
              }
              return workflowCommitFailure(error)
            })
          return 'error' in result ? { state: 'failed', outcome: result.error, output: result } : { state: 'completed', outcome: target }
        }
        return node.type === 'hold' ? { state: 'waiting', outcome: node.type, output: node.reason }
          : { state: 'failed', outcome: 'unsupported_workflow_action' }
      },
    })
    await prisma.$transaction(async tx => {
      const updated = await tx.workflowRunV2.update({ where: { id, version, status: 'running' },
        data: { status, version: { increment: 1 } } })
      if (status === 'waiting' && (waitingForEvidence(graph, cursor) || [...workflowSteps(graph, cursor).values()].some(({ node, cursor: local }) => {
        const result = local.results[node.id]
        return result?.state === 'waiting' && (node.waitUntil && !result.outcome ||
          ['notification_destination_required', 'unit_states_differ', 'agent_running', 'agent_busy', 'ticket_assignment_required', 't3_session', 't3_review', 'pr_checks'].includes(result.outcome ?? '') ||
          node.type === 'human_approval' && !result.output)
      }))) {
        await enqueueQueueJob(tx, { topic: 'workflow.run.execute', delayMs: 60000,
          idempotencyKey: 'workflow-v2:' + id + ':' + updated.version,
          payload: { actorContext, workflowRunId: id, graphVersion: 2, dispatchVersion: updated.version } })
      }
    })
  } catch (error) {
    const failure = workflowFailure(error)
    cursor.incident = { code: failure.outcome!, recovery: failure.recovery! }
    await prisma.workflowRunV2.updateMany({ where: { id, version, status: 'running' }, data: {
      cursor: JSON.parse(JSON.stringify(cursor)),
      version: { increment: 1 },
      status: Object.values(cursor.results).some(r => r.state === 'reconciling' || r.state === 'running')
        ? 'reconciling' : 'paused',
    } })
    throw error
  }
}
