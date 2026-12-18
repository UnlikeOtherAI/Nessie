import { enqueueQueueJob, workflowInstallationInTeamWhere } from '@nessie/db'
import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { computeNextCronRunAt, workflowSchemaParameters } from '@nessie/runtime'
import {
  workflowCommands as commands, WorkflowBindingV2Schema, WorkflowGraphV2SaveSchema, WorkflowGraphV2Schema,
  WorkflowTicketPlanSchema,
  WorkflowToolV2Schema,
  workflowSteps, workflowOrder, workflowStarters, matchesWorkflowTrigger, resolveWorkflowBinding,
  resolveWorkflowModels, type WorkflowCommandName, type AuthorizedActionContext,
  type WorkflowCursor, type WorkflowGraphV2,
} from '@nessie/schemas'
import { workflowModelContext } from './workflow-v2-models.js'
import { snapshotWorkflowPlan } from './workflow-v2-events.js'
import { canModifyProject } from './resource-authority.js'
import { findAccessibleTask } from './task-access.js'
import { readsWorkflowDefinitions, readWorkflowTicket, workflowViewer, type WorkflowSourceSink }
  from './workflow-v2-context.js'
import { executeWorkflowAttempt, retryWorkflowFailures, validateWorkflowExpressions, workflowPredicate } from './workflow-v2-execution.js'

const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value))
const conflict = () => new Error('WORKFLOW_REVISION_CONFLICT')
const validateGraph = (graph: WorkflowGraphV2) => {
  validateWorkflowExpressions(graph)
  if (graph.nodes.some(n => n.type === 'tool' && !WorkflowToolV2Schema.safeParse(n.tool).success))
    throw new Error('UNSUPPORTED_WORKFLOW_TOOL')
  for (const node of graph.nodes) if (node.type === 'trigger' && node.trigger.kind === 'schedule' &&
    !computeNextCronRunAt({ config: { cron: node.trigger.cron, timezone: 'UTC' }, currentDate: new Date() }))
    throw new Error('INVALID_WORKFLOW_SCHEDULE')
  if (/\bsecret_[\w-]+/.test(JSON.stringify(graph))) throw new Error('SECRET_REFERENCE_FORBIDDEN')
  return graph
}

export function memberWorkflowRead(key: WorkflowCommandName) {
  return ['workflow_plan_get', 'workflow_blockers_get', 'workflow_evidence_list', 'workflow_capabilities_list'].includes(key)
}

export async function workflowCommand(db: PrismaClient, actor: AuthorizedActionContext,
  key: WorkflowCommandName, args: Record<string, unknown>, consume: WorkflowSourceSink) {
  const viewer = workflowViewer(actor)
  if (!readsWorkflowDefinitions(viewer) && !memberWorkflowRead(key)) throw new Error('WORKFLOW_ADMIN_REQUIRED')
  const { teamId, organizationId, userId: actorId } = viewer
  const scope = { teamId, organizationId }
  const parsed = commands[key].schema.parse(args)
  const agent = actor.actionContext.agentId || actor.actionContext.agentCredentialId
  const checkOverride = (graph: WorkflowGraphV2) => {
    if (agent && graph.nodes.some(n => n.type === 'board_action' && n.overruleUncheckedEvals))
      throw new Error('PERSONAL_DECISION_REQUIRED')
  }
  if (commands[key].write && 'graph' in parsed) checkOverride(WorkflowGraphV2Schema.parse(parsed.graph))
  const execute = async (tx: Prisma.TransactionClient): Promise<unknown> => {
    async function enqueue<T extends { id: string; version: number; status: string }>(run: T) {
      if (run.status === 'pending') await enqueueQueueJob(tx, {
        topic: 'workflow.run.execute', idempotencyKey: 'workflow-v2:' + run.id + ':' + run.version,
        payload: { graphVersion: 2, dispatchVersion: run.version, actorContext: actor, workflowRunId: run.id },
      })
      return run
    }
    const ticket = async (ticketId: string) => {
      const task = await findAccessibleTask(tx, viewer, ticketId)
      if (!task?.projectId) throw new Error('TICKET_UNAVAILABLE')
      consume(task.projectId)
      return task
    }
    const revision = (id: string) => tx.workflowRevision.findFirstOrThrow({ where: { id, definition: scope } })
    const definition = async (id: string, expectedVersion?: number) => {
      const row = await tx.workflowDefinition.findFirstOrThrow({ where: { ...scope, id } })
      if (expectedVersion !== undefined && row.version !== expectedVersion) throw conflict()
      return row
    }
    const resolveSubworkflow = async (id: string) => WorkflowGraphV2Schema.parse((await revision(id)).graph)
    let expanded = 0
    const check = async (graph: WorkflowGraphV2, depth = 0): Promise<WorkflowGraphV2> => {
      if (depth > 4 || (expanded += graph.nodes.length) > 512) throw new Error('SUBWORKFLOW_LIMIT')
      if (depth && !graph.nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual'))
        throw new Error('MANUAL_TRIGGER_REQUIRED')
      if (commands[key].write) checkOverride(graph)
      for (const node of graph.nodes) if (node.type === 'subworkflow')
        await check(await resolveSubworkflow(node.revisionId), depth + 1)
      return validateGraph(graph)
    }
    const installation = (id: string) => tx.workflowInstallationV2.findFirstOrThrow({
      where: { id, revision: { definition: scope }, revokedAt: null }, include: { revision: true },
    })
    const bindings = async () => (await tx.workflowBinding.findMany({
      where: { installation: { revision: { definition: scope }, revokedAt: null } },
    })).map(row => ({ ...row, selector: WorkflowBindingV2Schema.parse(row.selector) }))
    switch (key) {
      case 'workflow_schema_get': return workflowSchemaParameters(commands.workflow_validate.schema.shape).properties.graph
      case 'workflow_capabilities_list': return { schemaVersion: 2, canManage: viewer.isOrganizationAdmin,
        commands: Object.keys(commands)
          .filter(k => viewer.isOrganizationAdmin || memberWorkflowRead(k as WorkflowCommandName)),
        starters: viewer.isOrganizationAdmin ? workflowStarters : [] }
      case 'workflow_validate': return check(WorkflowGraphV2SaveSchema.parse(commands[key].schema.parse(args).graph))
      case 'workflow_list': {
        const { version } = commands[key].schema.parse(args)
        const legacy = version === 2 ? [] : await tx.workflowTemplate.findMany({
          where: { organizationId, OR: [{ installations: { some: workflowInstallationInTeamWhere(teamId) } },
            { installations: { none: {} }, createdByActorType: 'user', createdByActorId: actorId }] },
          select: { id: true, name: true, version: true }, orderBy: { name: 'asc' },
        })
        const definitions = version === 1 ? [] : await tx.workflowDefinition.findMany({ where: scope, orderBy: { name: 'asc' },
        select: { id: true, name: true, version: true, revisions: { select: { id: true, version: true, installations: {
          select: { id: true, revokedAt: true, healthIssue: true, authorizedAt: true }, orderBy: { id: 'asc' },
        } }, orderBy: { version: 'desc' } } } })
        return [...definitions.map(row => ({ ...row, schemaVersion: 2 })),
          ...legacy.map(row => ({ ...row, schemaVersion: 1, workflowTemplateId: row.id }))]
      }
      case 'workflow_get': return definition(commands[key].schema.parse(args).definitionId)
      case 'workflow_create': {
        const a = commands[key].schema.parse(args)
        const graph = await check(WorkflowGraphV2SaveSchema.parse(a.graph))
        return tx.workflowDefinition.create({ data: { ...scope, name: a.name, graph: json(graph) } })
      }
      case 'workflow_clone': {
        const a = commands[key].schema.parse(args)
        const d = await definition(a.definitionId, a.expectedVersion)
        return tx.workflowDefinition.create({ data: { ...scope, name: a.name, graph: json(d.graph) } })
      }
      case 'workflow_diff':
      case 'workflow_publish':
      case 'workflow_rollback':
      case 'workflow_update': {
        const a = commands[key].schema.parse(args)
        const d = await definition(a.definitionId, a.expectedVersion)
        if (key === 'workflow_publish') return tx.workflowRevision.create({
          data: { definitionId: d.id, version: d.version,
            graph: json(await check(WorkflowGraphV2SaveSchema.parse(d.graph))) },
        })
        const old = key === 'workflow_rollback' ? await revision(commands[key].schema.parse(args).revisionId) : null
        if (old && old.definitionId !== d.id) throw conflict()
        const next = 'graph' in a ? await check(key === 'workflow_update' ? WorkflowGraphV2SaveSchema.parse(a.graph)
          : a.graph) : await check(WorkflowGraphV2Schema.parse(old?.graph))
        if (key === 'workflow_diff') return { before: d.graph, after: next, version: d.version }
        return tx.workflowDefinition.update({ where: { id: d.id, version: d.version },
          data: { name: key === 'workflow_update' ? commands[key].schema.parse(args).name : d.name, graph: json(next), version: { increment: 1 } } })
      }
      case 'workflow_revision_list': return tx.workflowRevision.findMany({ where: {
        definition: scope, definitionId: commands[key].schema.parse(args).definitionId,
      }, select: { id: true, version: true, createdAt: true }, orderBy: { version: 'desc' } })
      case 'workflow_revision_get': return revision(commands[key].schema.parse(args).revisionId)
      case 'workflow_install': {
        const rev = await revision(commands[key].schema.parse(args).revisionId)
        const graph = WorkflowGraphV2Schema.parse(rev.graph)
        await check(graph)
        for (const trigger of graph.nodes) {
          if (trigger.type !== 'trigger') continue
          if (['error_alert', 'schedule'].includes(trigger.trigger.kind)) {
            const created = new Set<string>()
            for (const id of workflowOrder(graph.nodes.map(n => n.id), graph.edges)) {
              const n = graph.nodes.find(step => step.id === id)!
              const incoming = graph.edges.filter(edge => edge.to === id)
              const hasTicket = incoming.length > 0 && incoming.every(edge => created.has(edge.from))
              if (n.type === 'board_action' && n.action === 'create_ticket') {
                if (!n.boardId) throw new Error('DESTINATION_BOARD_REQUIRED')
                created.add(n.id)
              } else if (hasTicket) created.add(n.id)
              else if (n.type === 'board_action' || n.type === 't3_session' && n.access === 'writer')
                throw new Error('TRIGGER_REQUIRES_TICKET')
            }
          }
        }
        return tx.workflowInstallationV2.create({ data: { revisionId: rev.id } })
      }
      case 'workflow_binding_list': return bindings()
      case 'workflow_binding_resolve': return resolveWorkflowBinding(await bindings(), commands[key].schema.parse(args).facts)
      case 'workflow_binding_set': {
        const a = commands[key].schema.parse(args)
        const item = await installation(a.installationId)
        if (a.selector.ticketId) await ticket(a.selector.ticketId)
        const board = a.selector.boardId && await tx.board.findFirst({
          where: { id: a.selector.boardId, organizationId, archivedAt: null }, select: { projectId: true },
        })
        if (a.selector.boardId && (!board || a.selector.projectId && a.selector.projectId !== board.projectId))
          throw new Error('BINDING_BOARD_UNAVAILABLE')
        const projectId = board ? board.projectId : a.selector.projectId
        if (projectId && !await canModifyProject(tx, viewer, projectId)) throw new Error('BINDING_PROJECT_UNAVAILABLE')
        if (a.selector.trigger && !WorkflowGraphV2Schema.parse(item.revision.graph).nodes.some(n =>
          n.type === 'trigger' && matchesWorkflowTrigger(n.trigger, a.selector.trigger!))) throw new Error('TRIGGER_MISMATCH')
        if (a.selector.trigger && a.selector.trigger.kind !== 'manual' && !item.grantId)
          throw new Error('RESPONSIBLE_PERSON_GRANT_REQUIRED')
        const next = { selector: a.selector }
        for (const b of await bindings()) {
          const conflictFacts = { ...b.selector, ...a.selector,
            trigger: b.selector.trigger && a.selector.trigger
              ? { ...b.selector.trigger, ...a.selector.trigger } : a.selector.trigger ?? b.selector.trigger,
            labels: [...(b.selector.labels ?? []), ...(a.selector.labels ?? [])] }
          resolveWorkflowBinding([b, next], conflictFacts)
        }
        const created = await tx.workflowBinding.create({
          data: { installationId: item.id, selector: json(a.selector) } })
        if (!a.selector.trigger || a.selector.trigger.kind === 'schedule') {
          const crons = new Set(WorkflowGraphV2Schema.parse(item.revision.graph).nodes.flatMap(n =>
            n.type === 'trigger' && n.trigger.kind === 'schedule' &&
            (!a.selector.trigger || matchesWorkflowTrigger(n.trigger, a.selector.trigger)) ? [n.trigger.cron] : []))
          for (const cron of crons) {
            if (a.selector.ticketId || a.selector.ticketType || a.selector.labels?.length || a.selector.repository)
              throw new Error('SCHEDULE_REQUIRES_TEAM_PROJECT_OR_BOARD')
            const at = computeNextCronRunAt({ config: { cron, timezone: 'UTC' }, currentDate: created.createdAt })
            if (!at) throw new Error('INVALID_WORKFLOW_SCHEDULE')
            await tx.$executeRaw`INSERT INTO workflow_schedule_clocks (binding_id, cron, next_at)
              VALUES (${created.id}::uuid, ${cron}, ${at})`
          }
        }
        return created
      }
      case 'workflow_plan_get':
      case 'workflow_evidence_list':
      case 'workflow_blockers_get': {
        const { ticketId } = commands[key].schema.parse(args)
        await ticket(ticketId)
        if (key === 'workflow_evidence_list') return tx.workUnit.findMany({
          where: { run: { taskId: ticketId, revision: { definition: scope } } }, select: { id: true, evidence: true },
        })
        const saved = await tx.workflowPlan.findFirst({ where: { taskId: ticketId, teamId } })
        if (key === 'workflow_blockers_get') return saved ? WorkflowTicketPlanSchema.parse(saved.plan).dependencies : []
        return saved ?? { version: 0, plan: null }
      }
      case 'workflow_plan_update':
      case 'workflow_plan_validate': {
        const a = commands[key].schema.parse(args)
        const taskId = a.plan.ticketId
        await ticket(taskId)
        await revision(a.plan.revisionId)
        await check(WorkflowGraphV2SaveSchema.parse(a.plan.graph))
        if (!('expectedVersion' in a)) return a.plan
        checkOverride(a.plan.graph)
        const data = { taskId, teamId, plan: json(a.plan) }
        if (!a.expectedVersion) return tx.workflowPlan.create({ data })
        return tx.workflowPlan.update({ where: { taskId, teamId, version: a.expectedVersion },
          data: { plan: data.plan, version: { increment: 1 } } })
      }
      case 'workflow_context_preview':
      case 'workflow_simulate':
      case 'workflow_model_resolve': {
        const a = commands[key].schema.parse(args)
        const live = a.ticketId ? await readWorkflowTicket(tx, actor, a.ticketId, consume, a.workUnitId) : {}
        if ('plan' in a) return resolveWorkflowModels(a.plan, { test: workflowPredicate(live),
          ...await workflowModelContext(tx, scope, {}, a.workUnitId) })
        if (!('graph' in a)) return live
        const cursor: WorkflowCursor = { results: {}, loops: {} }
        const status = await executeWorkflowAttempt({
          graph: await check(a.graph), resolveSubworkflow, cursor, admission: { event: 'manual', delegatedActorId: actorId },
          authorize: async () => viewer, hydrate: async () => ({ ...live, run: { loops: cursor.loops } }),
          persist: async () => {}, perform: async () => ({ state: 'waiting', outcome: 'external_effect' }),
        })
        return { cursor, status }
      }
      case 'workflow_run': {
        const a = commands[key].schema.parse(args)
        const item = await installation(a.installationId)
        if (a.ticketId) await ticket(a.ticketId)
        if (!WorkflowGraphV2Schema.parse(item.revision.graph).nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual'))
          throw new Error('MANUAL_TRIGGER_REQUIRED')
        const plan = a.ticketId && await tx.workflowPlan.findFirst({ where: { taskId: a.ticketId, teamId } })
        const saved = plan ? WorkflowTicketPlanSchema.parse(plan.plan) : null
        if (saved && saved.revisionId !== item.revisionId) throw conflict()
        await check(saved?.graph ?? WorkflowGraphV2Schema.parse(item.revision.graph))
        if (saved && !saved.graph.nodes.some(n => n.type === 'trigger' && n.trigger.kind === 'manual'))
          throw new Error('MANUAL_TRIGGER_REQUIRED')
        const snapshot = saved && snapshotWorkflowPlan(saved)
        return enqueue(await tx.workflowRunV2.create({ data: {
          installationId: item.id, revisionId: item.revisionId, delegatedActorId: actorId,
          taskId: a.ticketId, event: 'manual', cursor: json({ results: {}, loops: {}, plan: snapshot ?? undefined }),
          units: snapshot ? { create: snapshot.workUnits } : undefined,
        } }))
      }
      default: {
        const a = commands[key].schema.parse(args)
        const row = await tx.workflowRunV2.findFirstOrThrow({
          where: { id: a.runId, revision: { definition: scope }, delegatedActorId: actorId },
        })
        if (row.taskId) await ticket(row.taskId)
        const cursor = row.cursor as unknown as WorkflowCursor
        const graph = WorkflowGraphV2Schema.parse(cursor.plan?.graph ?? (await revision(row.revisionId)).graph)
        const steps = workflowSteps(graph, cursor)
        if (key === 'workflow_run_get') {
          const questions = Object.fromEntries([...steps].flatMap(([id, { node }]) => node.type === 'human_approval'
            ? [[id, node.question]] : node.type === 'hold' ? [[id, node.reason]] : []))
          const results = Object.fromEntries([...steps].map(([id, step]) => [id, step.cursor.results[step.node.id]]))
          return { ...row, questions, results, graph }
        }
        if (key === 'workflow_decision_explain') {
          const step = steps.get(commands[key].schema.parse(args).nodeId)
          return step?.cursor.results[step.node.id] ?? null
        }
        if (!('expectedVersion' in a) || row.version !== a.expectedVersion) throw conflict()
        if (key === 'workflow_approval_request') {
          const { nodeId } = commands[key].schema.parse(args)
          const step = steps.get(nodeId)
          const previous = step?.cursor.results[step.node.id]
          if (row.status !== 'waiting' || step?.node.type !== 'human_approval' ||
            previous?.state !== 'waiting' || previous.outcome !== 'human_approval') throw conflict()
          step.cursor.results[step.node.id] = { ...previous, outcome: 'approval_requested' }
        }
        if (key === 'workflow_retry') {
          if (row.status !== 'failed') throw conflict()
          retryWorkflowFailures(cursor)
        }
        if (key === 'workflow_resume') {
          delete cursor.incident
          if (!['paused', 'waiting', 'reconciling'].includes(row.status)) throw conflict()
          for (const { node, cursor: local } of steps.values()) {
            const result = local.results[node.id]
            if (!result || !['running', 'reconciling'].includes(result.state)) continue
            // Re-enter the same visit. Never rotate the operation key on a lost reply.
            local.results[node.id] = { state: 'waiting', recovery: 'verify_original_attempt' }
          }
        }
        if (key === 'workflow_pause' && !['pending', 'waiting'].includes(row.status)) throw conflict()
        let grantId = row.grantId
        if (row.event !== 'manual' && (key === 'workflow_resume' || key === 'workflow_retry')) {
          const live = await installation(row.installationId)
          if (!live.grantId || live.responsibleActorId !== actorId || live.revisionId !== row.revisionId)
            throw new Error('RESPONSIBLE_PERSON_GRANT_REQUIRED')
          // A replacement grant can only be adopted by the original person, on
          // explicit resume of this version. No agent or queue delivery can rotate it.
          if (live.grantId !== grantId) {
            if (agent || key !== 'workflow_resume') throw new Error('PERSONAL_DECISION_REQUIRED')
            grantId = live.grantId
          }
        }
        if (['completed', 'cancelled', 'running'].includes(row.status) ||
          row.status === 'reconciling' && key !== 'workflow_resume' && key !== 'workflow_cancel') throw conflict()
        const status = key === 'workflow_cancel' ? 'cancelled' : key === 'workflow_pause' ? 'paused'
          : 'pending'
        return enqueue(await tx.workflowRunV2.update({ where: { id: row.id, version: row.version },
          data: { status, grantId, cursor: json(cursor), version: { increment: 1 } } }))
      }
    }
  }
  if (!('idempotencyKey' in parsed)) return db.$transaction(execute, { timeout: 15000 })
  if (typeof parsed.idempotencyKey !== 'string') throw new Error('IDEMPOTENCY_KEY_REQUIRED')
  const receipt = { teamId, actorId, key: parsed.idempotencyKey }
  const digest = createHash('sha256').update(JSON.stringify([key, parsed])).digest('hex')
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM teams WHERE id = ${teamId}::uuid FOR UPDATE`
    const prior = await tx.workflowCommandReceipt.findUnique({ where: { teamId_actorId_key: receipt } })
    if (prior) {
      if (prior.digest !== digest) throw new Error('IDEMPOTENCY_KEY_REUSED')
      return prior.result
    }
    const result = await execute(tx)
    await tx.workflowCommandReceipt.create({ data: { ...receipt, digest, result: json(result) } })
    return result
  })
}
