import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { Prisma } from '@prisma/client'
import { taskInTeamWhere } from '@nessie/db'
import { createProjectTask, projectTaskVisibilityFor } from '@nessie/team-admin'
import { ClientTaskReferenceSchema, TaskRecordSchema, type AuthorizedActionContext,
  type ClientTaskReference, type ClientTaskCreateSchema, type ClientTaskChangeSchema,
  type ClientTaskQuerySchema, type TaskEventOrigin } from '@nessie/schemas'
import type { z } from 'zod'
import type { RouteDeps } from '../../routes/types.js'
import { createCrmRecordService } from './crm-records/service.js'
import { CrmRecordError } from './crm-records/provider.js'
import { listSelectedTeamPeople } from '../selected-team-people.js'
import { getTask, updateTask, transitionTask } from '../tasks.js'

const terminal = ['done', 'cancelled', 'failed'] as const
const notFound = () => new CrmRecordError(404, 'CLIENT_TASK_NOT_FOUND')

/** One Task authority for browser and chat. No provider tasks or customer values are persisted. */
export const createClientTaskService = (deps: RouteDeps, crm = createCrmRecordService({
  prisma: deps.prisma, secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  deepCrm: { mcpUrl: deps.config.integrations.deepCrmMcpUrl, identity: deps.deepCrmMcpIdentity ?? null },
  encryptionKeyRing: deps.encryptionKeyRing,
})) => {
  const people = (actor: AuthorizedActionContext) => listSelectedTeamPeople(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
    identity: actor.actionContext.uoaIdentity,
  }, deps.uoaIdentityDirectory)
  const reference = async (actor: AuthorizedActionContext, ref: ClientTaskReference) => {
    if (!actor.tenant.teamId || ref.teamId !== actor.tenant.teamId) throw notFound()
    return crm.get(actor, { ...ref, kind: 'objects' }, ref.recordId)
  }
  const visibility = (actor: AuthorizedActionContext) => projectTaskVisibilityFor(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
    userId: actor.actor.actorId, isOrganizationAdmin: actor.actor.roles?.some(role => ['owner', 'admin'].includes(role)) ?? false,
    uoaIdentity: actor.actionContext.uoaIdentity,
  })
  const read = async (actor: AuthorizedActionContext, id: string) => {
    const task = await getTask(deps.prisma, id, actor.tenant.organizationId, await visibility(actor),
      actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
    const ref = ClientTaskReferenceSchema.safeParse(task?.clientReference)
    if (!task || !ref.success) throw notFound()
    const client = await reference(actor, ref.data)
    const history = await deps.prisma.taskEvent.findMany({ where: { taskId: task.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 200,
      select: { id: true, eventType: true, payload: true, createdAt: true } })
    return { task: TaskRecordSchema.parse(task), clientLabel: client.record.displayName,
      history: history.map(event => ({ ...event, createdAt: event.createdAt.toISOString() })) }
  }
  const list = async (actor: AuthorizedActionContext, query: z.infer<typeof ClientTaskQuerySchema>) => {
    if (!actor.tenant.teamId) throw notFound()
    const rows = await deps.prisma.task.findMany({ where: {
      organizationId: actor.tenant.organizationId, AND: [taskInTeamWhere(actor.tenant.teamId),
        ...Object.entries({ provider: query.provider, objectId: query.objectId, recordId: query.recordId })
          .flatMap(([key, value]) => value ? [{ clientReference: { path: [key], equals: value } }] : [])],
      clientReference: { not: Prisma.DbNull }, archivedAt: null,
      ...(query.assignee !== 'all' ? { assigneeUserId: query.assignee === 'me' ? actor.actor.actorId : query.assignee } : {}),
      status: query.state === 'history' ? { in: [...terminal] } : { notIn: [...terminal] },
      ...(query.state === 'overdue' ? { dueDate: { lt: new Date() } } : {}),
    }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], take: 101, select: { id: true, clientReference: true } })
    const matching = rows.filter(row => {
      const ref = ClientTaskReferenceSchema.safeParse(row.clientReference)
      return ref.success && (!query.provider || query.provider === ref.data.provider)
        && (!query.objectId || query.objectId === ref.data.objectId)
        && (!query.recordId || query.recordId === ref.data.recordId)
    })
    const items = []
    for (const row of matching.slice(0, 100)) {
      try { items.push(await read(actor, row.id)) }
      catch (error) { if (!(error instanceof CrmRecordError && error.status === 404)) throw error }
    }
    return { items, truncated: rows.length > 100 }
  }
  const create = async (actor: AuthorizedActionContext, input: z.infer<typeof ClientTaskCreateSchema>,
    requestId: string, origin: TaskEventOrigin) => {
    await reference(actor, input.clientReference)
    const teamPeople = await people(actor)
    if (!teamPeople.some(person => person.id === input.assigneeUserId)) {
      throw new CrmRecordError(400, 'CLIENT_TASK_ASSIGNEE_NOT_IN_TEAM')
    }
    const existing = await deps.prisma.task.findUnique({ where: { id: requestId }, select: { id: true,
      organizationId: true, createdByUserId: true, clientReference: true } })
    if (existing) {
      if (existing.organizationId !== actor.tenant.organizationId || existing.createdByUserId !== actor.actor.actorId
        || !ClientTaskReferenceSchema.safeParse(existing.clientReference).success
        || Object.entries(input.clientReference).some(([key, value]) =>
          (existing.clientReference as Record<string, unknown>)[key] !== value)) throw notFound()
      return read(actor, existing.id)
    }
    const task = await createProjectTask(deps.prisma, { ...input, id: requestId,
      actorContext: actor, organizationId: actor.tenant.organizationId, createdByUserId: actor.actor.actorId,
      teamId: actor.tenant.teamId!, dueDate: new Date(input.dueDate),
      remindAt: input.remindAt ? new Date(input.remindAt) : null, origin,
      assignmentMember: async id => teamPeople.some(person => person.id === id) })
    if ('error' in task) throw new CrmRecordError(400, task.error)
    return read(actor, task.id)
  }
  const change = async (actor: AuthorizedActionContext, taskId: string,
    input: z.infer<typeof ClientTaskChangeSchema>, origin: TaskEventOrigin) => {
    const current = await read(actor, taskId)
    if (terminal.includes(current.task.status as typeof terminal[number])) {
      throw new CrmRecordError(409, 'CLIENT_TASK_ALREADY_CLOSED')
    }
    const result = input.action === 'reschedule'
      ? await updateTask(deps.prisma, { taskId, organizationId: actor.tenant.organizationId,
          actorId: actor.actor.actorId, actorContext: actor, origin,
          fields: { dueDate: new Date(input.dueDate),
            remindAt: input.remindAt === undefined ? current.task.remindAt ? new Date(input.dueDate) : null
              : input.remindAt ? new Date(input.remindAt) : null,
            ...(input.reason ? { reason: input.reason } : {}) } }, deps.encryptionKeyRing, deps.humanAuthority)
      : await transitionTask(deps.prisma, { taskId, organizationId: actor.tenant.organizationId,
          actorId: actor.actor.actorId, origin, status: input.action === 'complete' ? 'done' : 'cancelled',
          ...(input.reason ? { reason: input.reason } : {}) })
    if ('error' in result) throw new CrmRecordError(409, result.error)
    return read(actor, taskId)
  }
  return { people, reference, read, list, create, change }
}
