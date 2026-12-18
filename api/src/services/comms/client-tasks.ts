import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { Prisma } from '@prisma/client'
import { taskInTeamWhere, teamViewerOf } from '@nessie/db'
import { ClientTaskClosedError, createProjectTask, projectTaskVisibilityFor, projectTaskVisibilityWhere } from '@nessie/team-admin'
import { ClientTaskReferenceSchema, TaskRecordSchema, type AuthorizedActionContext,
  type ClientTaskReference, type ClientTaskCreateSchema, type ClientTaskChangeSchema,
  encodeKeysetCursor, decodeKeysetCursor, resolvePageLimit,
  type ClientTaskQuerySchema, type ClientTaskSearchSchema, type TaskEventOrigin } from '@nessie/schemas'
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
  // A guest of the team has no Clients section, so no client task is theirs to do.
  const people = async (actor: AuthorizedActionContext) => {
    if (!actor.tenant.teamId) throw notFound()
    return (await listSelectedTeamPeople(deps.prisma, {
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
      identity: actor.actionContext.uoaIdentity,
    }, deps.uoaIdentityDirectory)).filter(person => !person.guest)
  }
  const reference = async (actor: AuthorizedActionContext, ref: ClientTaskReference) => {
    if (!actor.tenant.teamId || ref.teamId !== actor.tenant.teamId) throw notFound()
    return crm.get(actor, { ...ref, kind: 'objects' }, ref.recordId)
  }
  const visibility = (actor: AuthorizedActionContext) => projectTaskVisibilityFor(deps.prisma, {
    organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId!,
    userId: actor.actor.actorId, isOrganizationAdmin: actor.actor.roles?.some(role => ['owner', 'admin'].includes(role)) ?? false,
  })
  const read = async (actor: AuthorizedActionContext, id: string,
    resolveReference = reference, includeHistory = true) => {
    if (!actor.tenant.teamId) throw notFound()
    const task = await getTask(deps.prisma, id, actor.tenant.organizationId, await visibility(actor),
      actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
    const ref = ClientTaskReferenceSchema.safeParse(task?.clientReference)
    if (!task || !ref.success) throw notFound()
    const client = await resolveReference(actor, ref.data)
    const history = includeHistory ? await deps.prisma.taskEvent.findMany({ where: { taskId: task.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200,
      select: { id: true, eventType: true, payload: true, createdAt: true } }) : []
    return { task: TaskRecordSchema.parse(task), clientLabel: client.record.displayName,
      history: history.reverse().map(event => ({ ...event, createdAt: event.createdAt.toISOString() })) }
  }
  const list = async (actor: AuthorizedActionContext, query: z.infer<typeof ClientTaskQuerySchema>) => {
    if (!actor.tenant.teamId) throw notFound()
    const cursor = decodeKeysetCursor(query.cursor)
    if (query.cursor && (!cursor || !/^[0-9a-f-]{36}$/i.test(cursor.id))) {
      throw new CrmRecordError(400, 'CLIENT_TASK_CURSOR_INVALID')
    }
    const limit = resolvePageLimit(query.limit)
    const noDueDate = new Date('9999-12-31T23:59:59.999Z')
    const rows = await deps.prisma.task.findMany({ where: {
      organizationId: actor.tenant.organizationId, AND: [taskInTeamWhere(actor.tenant.teamId, teamViewerOf(actor)),
        projectTaskVisibilityWhere(await visibility(actor)),
        ...Object.entries({ provider: query.provider, objectId: query.objectId, recordId: query.recordId })
          .flatMap(([key, value]) => value ? [{ clientReference: { path: [key], equals: value } }] : []),
        ...(cursor ? [{ OR: [
          ...(cursor.createdAt < noDueDate ? [{ dueDate: { gt: cursor.createdAt } }, { dueDate: null }] : []),
          { dueDate: cursor.createdAt.getTime() === noDueDate.getTime() ? null : cursor.createdAt,
            id: { gt: cursor.id } },
        ] }] : []),
      ], clientReference: { not: Prisma.DbNull }, archivedAt: null,
      ...(query.assignee !== 'all' ? { assigneeUserId: query.assignee === 'me' ? actor.actor.actorId : query.assignee } : {}),
      status: query.state === 'history' ? { in: [...terminal] } : { notIn: [...terminal] },
      ...(query.state === 'overdue' ? { dueDate: { lt: new Date() } } : {}),
    }, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], take: limit + 1,
    select: { id: true, dueDate: true } })
    const scanned = rows.slice(0, limit)
    const cache = new Map<string, ReturnType<typeof reference>>()
    const resolveReference: typeof reference = (currentActor, ref) => {
      const key = JSON.stringify([ref.provider, ref.teamId, ref.objectId, ref.recordId])
      let result = cache.get(key)
      if (!result) { result = reference(currentActor, ref); cache.set(key, result) }
      return result
    }
    const items = []
    for (let start = 0; start < scanned.length; start += 5) {
      const batch = await Promise.all(scanned.slice(start, start + 5).map(async row => {
        try { return await read(actor, row.id, resolveReference, false) }
        catch (error) {
          if (error instanceof CrmRecordError && error.status === 404) return null
          throw error
        }
      }))
      items.push(...batch.filter(item => item !== null))
    }
    const last = scanned.at(-1)
    const hasMore = rows.length > limit
    return { items, meta: { hasMore,
      nextCursor: hasMore && last ? encodeKeysetCursor({ id: last.id, createdAt: last.dueDate ?? noDueDate }) : null,
      prevCursor: null } }
  }
  const create = async (actor: AuthorizedActionContext, input: z.infer<typeof ClientTaskCreateSchema>,
    requestId: string, origin: TaskEventOrigin, projectId?: string) => {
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
    let task
    try { task = await createProjectTask(deps.prisma, { ...input, id: requestId,
      actorContext: actor, organizationId: actor.tenant.organizationId, createdByUserId: actor.actor.actorId,
      ...(projectId ? { projectId } : {}),
      teamId: actor.tenant.teamId!, dueDate: new Date(input.dueDate),
      remindAt: input.remindAt ? new Date(input.remindAt) : null, origin,
      assignmentMember: async id => teamPeople.some(person => person.id === id) }) }
    catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const saved = await deps.prisma.task.findUnique({ where: { id: requestId }, select: { createdByUserId: true } })
        if (saved?.createdByUserId === actor.actor.actorId) return read(actor, requestId)
      }
      throw error
    }
    if ('error' in task) throw new CrmRecordError(400, task.error)
    return read(actor, task.id)
  }
  const change = async (actor: AuthorizedActionContext, taskId: string,
    input: z.infer<typeof ClientTaskChangeSchema>, origin: TaskEventOrigin) => {
    const current = await read(actor, taskId)
    if (terminal.includes(current.task.status as typeof terminal[number])) {
      throw new CrmRecordError(409, 'CLIENT_TASK_ALREADY_CLOSED')
    }
    try {
    const result = input.action === 'reschedule'
      ? await updateTask(deps.prisma, { taskId, organizationId: actor.tenant.organizationId,
          actorId: actor.actor.actorId, actorContext: actor, origin, requireOpen: true,
          preserveReminderOffset: input.remindAt === undefined,
          fields: { dueDate: new Date(input.dueDate),
            ...(input.remindAt === undefined ? {} : { remindAt: input.remindAt ? new Date(input.remindAt) : null }),
            ...(input.reason ? { reason: input.reason } : {}) } }, deps.encryptionKeyRing, deps.humanAuthority)
      : await transitionTask(deps.prisma, { taskId, organizationId: actor.tenant.organizationId,
          actorId: actor.actor.actorId, origin, status: input.action === 'complete' ? 'done' : 'cancelled',
          ...(input.reason ? { reason: input.reason } : {}) }, deps.encryptionKeyRing, deps.humanAuthority)
    if ('error' in result) throw new CrmRecordError(409, result.error)
    return read(actor, taskId)
    } catch (error) {
      if (error instanceof ClientTaskClosedError) throw new CrmRecordError(409, 'CLIENT_TASK_ALREADY_CLOSED')
      throw error
    }
  }
  const search = async (actor: AuthorizedActionContext, input: z.infer<typeof ClientTaskSearchSchema>) => {
    if (!actor.tenant.teamId) throw notFound()
    if (input.kind === 'record' && !input.objectId) throw new CrmRecordError(400, 'CRM_OBJECT_REQUIRED')
    const page = await crm.list(actor, input.kind === 'business' ? 'businesses'
      : input.kind === 'person' ? 'contacts' : 'objects', {
      teamId: actor.tenant.teamId, query: input.query, limit: 25,
      ...(input.cursor ? { cursor: input.cursor } : {}),
      ...(input.kind === 'location' ? { role: 'location' as const } : {}),
      ...(input.objectId ? { objectId: input.objectId } : {}),
    })
    if (page.scopes.some(scope => scope.status !== 'ready')) throw new CrmRecordError(503, 'CRM_UNAVAILABLE')
    return { records: page.records.map(record => ({ label: record.displayName,
      reference: { provider: record.provider, teamId: record.teamId,
        objectId: record.objectId, recordId: record.id } })), nextCursor: page.nextCursor }
  }
  return { people, search, reference, read, list, create, change }
}
