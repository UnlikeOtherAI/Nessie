import { taskInTeamWhere } from '@nessie/db'
import { devMachineVisible, readDevMachines } from '@nessie/executor-manage'
import { DevPlacementSchema, DevPlacementViewSchema } from '@nessie/schemas'
import { canActorEditProjectBoards, triageWritableTasksWhere } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createTaskActivityGate } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

export const registerDevPlacementRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const gate = createTaskActivityGate(deps)
  app.route({ method: ['GET', 'PUT'], url: '/api/v1/executors/dev/placement/:taskId', handler: async (request, reply) => {
    const params = parseInput(z.object({ taskId: z.string().uuid() }), request.params, reply)
    if (!params) return reply
    const { taskId } = params
    const admitted = await gate(request, reply, taskId)
    const viewer = admitted?.actor
    if (!admitted || !viewer?.userId) return reply
    const actor = admitted.actorContext
    const setByUserId = viewer.userId
    const update = request.method === 'PUT' ? parseInput(DevPlacementSchema, request.body, reply) : null
    if (request.method === 'PUT' && !update) return reply
    const result = await deps.prisma.$transaction(async db => {
      if (update) await db.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId}::uuid FOR NO KEY UPDATE`
      const task = await db.task.findFirst({ where: { id: taskId, organizationId: actor.tenant.organizationId,
        AND: [taskInTeamWhere(viewer.teamId)] },
      select: { projectId: true, board: { select: { archivedAt: true } } } })
      if (!task) return { error: 'NOT_FOUND' } as const
      const canEdit = task.projectId
        ? !task.board?.archivedAt && await canActorEditProjectBoards(db, actor, task.projectId)
        : !!await db.task.count({ where: { ...triageWritableTasksWhere(viewer), id: taskId, projectId: null } })
      if (update && !canEdit) return { error: 'FORBIDDEN' } as const
      const stored = update ?? await db.devTicketPlacement.findUnique({ where: { taskId },
        select: { pinnedMachineId: true, platform: true } }) ?? { pinnedMachineId: null, platform: null }
      const placement = DevPlacementSchema.parse(stored)
      const admissionPlacement = { ...placement }
      if (placement.pinnedMachineId && !await devMachineVisible(db, actor, placement.pinnedMachineId)) {
        if (update) return { error: 'NOT_FOUND' } as const
        placement.pinnedMachineId = null
      }
      if (update) {
        await db.devTicketPlacement.upsert({ where: { taskId }, create: { taskId, ...update, setByUserId },
          update: { ...update, setByUserId } })
      }
      return { placement, admissionPlacement, canEdit } as const
    })
    if (result.error === 'NOT_FOUND') return sendApiError(reply, 404, result.error, 'Ticket or computer is unavailable.')
    if (result.error === 'FORBIDDEN') return sendApiError(reply, 403, result.error, 'Ticket placement is read-only.')
    reply.header('Cache-Control', 'no-store')
    const { placement, canEdit } = result
    const machines = await readDevMachines(deps.prisma, deps.encryptionKeyRing, actor, new Date(),
      result.admissionPlacement)
    const rank = (m: typeof machines[number]) => m.settings.kind === 'team' ? 0 : m.viewer.owns ? 1 : 2
    machines.sort((a, b) => rank(a) - rank(b) || Number(b.now.sessions.available) - Number(a.now.sessions.available))
    return createApiResponse(DevPlacementViewSchema.parse({ placement, canEdit, options: machines.map(m => ({
      machineId: m.id, label: m.label, kind: m.settings.kind, os: m.os, sessions: m.sessions,
      eligible: m.now.sessions.available, reason: m.now.sessions.reason, changesAt: m.now.sessions.changesAt,
    })) }))
  } })
}
