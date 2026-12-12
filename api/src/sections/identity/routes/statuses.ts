import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import {
  CreateUserStatusBodySchema,
  CreateUserStatusRuleBodySchema,
  CreateUserStatusScheduleBodySchema,
  UpdateUserStatusBodySchema,
  UpdateUserStatusRuleBodySchema,
  UpdateUserStatusScheduleBodySchema,
  UserStatusRecordSchema,
} from '../contracts/users-presence.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import {
  clearActiveUserStatus,
  createUserStatus,
  createUserStatusRule,
  createUserStatusSchedule,
  deleteUserStatus,
  deleteUserStatusRule,
  deleteUserStatusSchedule,
  getUserStatus,
  listUserStatuses,
  setActiveUserStatus,
  updateUserStatus,
  updateUserStatusRule,
  updateUserStatusSchedule,
  UserStatusServiceError,
} from '../services/user-statuses.js'
import type { IdentitySectionDeps } from '../deps.js'

const StatusParamsSchema = z.object({ statusId: z.string().min(1) })
const RuleParamsSchema = StatusParamsSchema.extend({ ruleId: z.string().min(1) })
const ScheduleParamsSchema = StatusParamsSchema.extend({ scheduleId: z.string().min(1) })

const sendStatusError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof UserStatusServiceError) {
    sendApiError(reply, error.httpStatus, error.code, error.message)
    return true
  }
  return false
}

export const registerStatusRoutes = (app: FastifyInstance, deps: IdentitySectionDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  const ownerFromRequest = (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return null
    if (!requireUserActor(actorContext, reply)) return null
    return {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    }
  }

  app.get('/statuses', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const statuses = await listUserStatuses(prisma, owner)
    return createApiResponse(UserStatusRecordSchema.array().parse(statuses))
  })

  app.post('/statuses', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(CreateUserStatusBodySchema, request.body, reply)
    if (!body) return reply

    const status = await createUserStatus(prisma, owner, body)
    return reply.code(201).send(createApiResponse(UserStatusRecordSchema.parse(status)))
  })

  app.delete('/statuses/active', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    await clearActiveUserStatus(prisma, owner)
    return createApiResponse({ ok: true })
  })

  app.get('/statuses/:statusId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const params = parseInput(StatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { statusId } = params
    try {
      const status = await getUserStatus(prisma, owner, statusId)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/statuses/:statusId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(UpdateUserStatusBodySchema, request.body, reply)
    if (!body) return reply

    const params = parseInput(StatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { statusId } = params
    try {
      const status = await updateUserStatus(prisma, owner, statusId, body)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/statuses/:statusId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const params = parseInput(StatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { statusId } = params
    try {
      await deleteUserStatus(prisma, owner, statusId)
      return createApiResponse({ ok: true })
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.post('/statuses/:statusId/activate', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const params = parseInput(StatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { statusId } = params
    try {
      const status = await setActiveUserStatus(prisma, owner, statusId)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.post('/statuses/:statusId/schedules', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(CreateUserStatusScheduleBodySchema, request.body, reply)
    if (!body) return reply

    const params = parseInput(StatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { statusId } = params
    try {
      const status = await createUserStatusSchedule(prisma, owner, statusId, body)
      return reply.code(201).send(createApiResponse(UserStatusRecordSchema.parse(status)))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/statuses/:statusId/schedules/:scheduleId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(UpdateUserStatusScheduleBodySchema, request.body, reply)
    if (!body) return reply

    const params = parseInput(ScheduleParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { scheduleId, statusId } = params
    try {
      const status = await updateUserStatusSchedule(prisma, owner, statusId, scheduleId, body)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/statuses/:statusId/schedules/:scheduleId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const params = parseInput(ScheduleParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { scheduleId, statusId } = params
    try {
      const status = await deleteUserStatusSchedule(prisma, owner, statusId, scheduleId)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.post('/statuses/:statusId/rules', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(CreateUserStatusRuleBodySchema, request.body, reply)
    if (!body) return reply

    const params = parseInput(StatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { statusId } = params
    try {
      const status = await createUserStatusRule(prisma, owner, statusId, body)
      return reply.code(201).send(createApiResponse(UserStatusRecordSchema.parse(status)))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.patch('/statuses/:statusId/rules/:ruleId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const body = parseInput(UpdateUserStatusRuleBodySchema, request.body, reply)
    if (!body) return reply

    const params = parseInput(RuleParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { ruleId, statusId } = params
    try {
      const status = await updateUserStatusRule(prisma, owner, statusId, ruleId, body)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })

  app.delete('/statuses/:statusId/rules/:ruleId', async (request, reply) => {
    const owner = ownerFromRequest(request, reply)
    if (!owner) return reply

    const params = parseInput(RuleParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { ruleId, statusId } = params
    try {
      const status = await deleteUserStatusRule(prisma, owner, statusId, ruleId)
      return createApiResponse(UserStatusRecordSchema.parse(status))
    } catch (error) {
      if (sendStatusError(reply, error)) return reply
      throw error
    }
  })
}
