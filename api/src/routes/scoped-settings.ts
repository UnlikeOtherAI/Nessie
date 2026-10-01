import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import {
  freshTeamAuthority, readCurrentTeamDirectory,
  isLockedAbove,
  isAdminAuthoredScopedSettingKey,
  LOCAL_INFERENCE_ENABLED_SETTING_KEY,
  lockExplanation,
  resolveScopedSetting,
  resolveScopedSettings,
  SCOPED_SETTING_ERROR_CODES,
  ScopedSettingError,
  writeScopedSetting,
  type SettingScope,
} from '@nessie/runtime'

import { MODEL_TIERS_SETTING_KEY } from '@nessie/schemas'

import {
  ResolvedSettingListSchema,
  WriteScopedSettingBodySchema,
} from '../contracts/scoped-settings.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

/**
 * Keys whose value is validated against something this generic route cannot
 * see, each written only through its own route. Reading them here stays
 * allowed — the gates below are the same — but a write would skip the check.
 */
const RESERVED_SETTING_WRITES: ReadonlyMap<string, string> = new Map([
  // A level must name a model the scope may use, read from the live catalogue.
  [MODEL_TIERS_SETTING_KEY, 'PUT /api/inference/model-tiers/settings'],
])

/**
 * Settings resolved across organisation → team → person.
 *
 * A caller asks for the level it is editing and gets back both the value in
 * force there and, when an ancestor has locked the key, which ancestor did —
 * so the surface can grey the control and say why instead of offering an edit
 * the write below would refuse.
 */

const isTeamInOrganization = async (
  _prisma: RouteDeps['prisma'],
  organizationId: string,
  teamId: string,
): Promise<boolean> => {
  const original = await freshTeamAuthority()
  return original.scope.organizationId === organizationId && original.scope.teamId === teamId
}

/**
 * The team level of a personal cascade, verified.
 *
 * A person's own setting still sits under whatever their team locked, so the
 * team must be part of resolving it. The id is never taken on the caller's
 * word: an unverified one would let any member ask whether an arbitrary team
 * has locked a key. Only the original admitted Team is used; a different
 * requested Team is refused before resolving any setting.
 */
const memberTeamId = async (
  _prisma: RouteDeps['prisma'],
  organizationId: string,
  userId: string,
  teamId: string | undefined,
): Promise<string | null> => {
  const original = await freshTeamAuthority()
  return original.scope.organizationId === organizationId && original.scope.principalId === userId
    && original.scope.principalKind === 'user' && (!teamId || teamId === original.scope.teamId)
    ? original.scope.teamId : null
}

export const registerScopedSettingsRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  /**
   * Who may write which level, mirroring the routes a person's buttons already
   * call: the organisation and its teams are owner-or-admin (matching the
   * organisation PATCH and the team settings route), and a personal setting is
   * the person's own.
   */
  const authorizeScope = async (
    reply: FastifyReply,
    input: {
      organizationId: string
      userId: string
      isOwnerOrAdmin: boolean
      scope: SettingScope
      teamId?: string | undefined
    },
  ): Promise<boolean> => {
    if (input.scope === 'user') return true
    if (!input.isOwnerOrAdmin) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Only owners and admins can change this setting.')
      return false
    }
    if (input.scope === 'team') {
      if (!input.teamId) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'A team setting needs a team.')
        return false
      }
      if (!(await isTeamInOrganization(prisma, input.organizationId, input.teamId))) {
        // Indistinguishable from a team that does not exist.
        sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
        return false
      }
    }
    return true
  }

  const resolveRole = async (
    organizationId: string,
    userId: string,
  ): Promise<{ isOwnerOrAdmin: boolean } | null> => {
    const original = await freshTeamAuthority()
    if (original.scope.organizationId !== organizationId || original.scope.principalId !== userId
      || original.scope.principalKind !== 'user') return null
    return { isOwnerOrAdmin: original.organizationRole === 'owner' || original.organizationRole === 'admin' }
  }

  const authorizeAdminAuthoredKey = async (
    reply: FastifyReply,
    key: string,
    actorContext: NonNullable<ReturnType<typeof requireActorContext>>,
    organizationId: string,
    userId: string,
  ): Promise<boolean> => {
    if (!isAdminAuthoredScopedSettingKey(key)) return true
    const original = await freshTeamAuthority()
    if (original.scope.organizationId === organizationId && original.scope.principalId === userId
      && actorContext.actor.actorId === userId && original.scope.principalKind === 'user'
      && (original.organizationRole === 'owner' || original.organizationRole === 'admin')) return true
    sendApiError(reply, 403, 'ORGANIZATION_ADMIN_REQUIRED',
      'Organisation administrator access is required for this setting.')
    return false
  }

  app.get('/api/settings/scoped', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = request.query as { keys?: string; scope?: string; teamId?: string; userId?: string }
    const keys = (query.keys ?? '').split(',').map((key) => key.trim()).filter(Boolean)
    const scope = (query.scope ?? 'user') as SettingScope
    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId

    const role = await resolveRole(organizationId, userId)
    if (!role) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Your access to this organisation is not active.')
      return reply
    }
    if (!(await authorizeScope(reply, { ...role, organizationId, scope, teamId: query.teamId, userId }))) {
      return reply
    }

    // An administrator may inspect the effective decision for one selected
    // person, but only for the registered administrator-authored local
    // inference key.  Keeping the exception here (instead of teaching the
    // generic resolver an arbitrary user selector) preserves self-only reads
    // for every other personal setting.
    const targetedLocalInferenceRead = query.userId !== undefined
    if (targetedLocalInferenceRead && (
      scope !== 'user'
      || keys.length !== 1
      || keys[0] !== LOCAL_INFERENCE_ENABLED_SETTING_KEY
    )) {
      sendApiError(reply, 400, 'VALIDATION_ERROR',
        'A selected person is only supported for the Local Ollama personal setting.')
      return reply
    }

    for (const key of keys) {
      if (!await authorizeAdminAuthoredKey(reply, key, actorContext, organizationId, userId)) {
        return reply
      }
    }

    let resolvedUserId = userId
    if (targetedLocalInferenceRead) {
      const targetUserId = z.string().uuid().safeParse(query.userId)
      if (!targetUserId.success) {
        sendApiError(reply, 400, 'VALIDATION_ERROR', 'The selected member is invalid.')
        return reply
      }
      resolvedUserId = targetUserId.data
      const target = (await readCurrentTeamDirectory()).find((person) => person.userId === resolvedUserId)
      if (!target) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Member not found')
        return reply
      }
    }

    const personalTeamId = await memberTeamId(prisma, organizationId, userId, query.teamId)
    if (!personalTeamId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return reply
    }
    if (scope === 'organization' || (targetedLocalInferenceRead && resolvedUserId !== userId)) {
      sendApiError(reply, 503, 'NOT_READY', 'This setting is temporarily unavailable.')
      return reply
    }

    const resolved = await resolveScopedSettings(prisma, {
      organizationId,
      teamId: personalTeamId,
      userId: scope === 'user' ? resolvedUserId : null,
    }, keys)

    await freshTeamAuthority()
    return createApiResponse(
      ResolvedSettingListSchema.parse({
        settings: keys.map((key) => {
          const setting = resolved.get(key) ?? {
            key, lockedAtScope: null, setAtScope: null, value: null,
          }
          return {
            ...setting,
            canEdit: !isLockedAbove(setting, scope),
            lockedHere: setting.lockedAtScope === scope,
          }
        }),
      }),
    )
  })

  app.put('/api/settings/scoped/:key', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { key } = request.params as { key: string }
    const reservedRoute = RESERVED_SETTING_WRITES.get(key)
    if (reservedRoute) {
      sendApiError(reply, 400, 'SETTING_KEY_RESERVED',
        `This setting is written only through ${reservedRoute}, which validates it.`)
      return reply
    }
    const body = parseInput(WriteScopedSettingBodySchema, request.body, reply)
    if (!body) return reply

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const role = await resolveRole(organizationId, userId)
    if (!role) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Your access to this organisation is not active.')
      return reply
    }
    if (body.scope === 'organization' || isAdminAuthoredScopedSettingKey(key)) {
      sendApiError(reply, 503, 'NOT_READY', 'This setting is temporarily unavailable.')
      return reply
    }
    if (!(await authorizeScope(reply, {
      ...role, organizationId, scope: body.scope, teamId: body.teamId ?? undefined, userId,
    }))) {
      return reply
    }

    // A personal write sits under the caller's own team as well as the
    // organisation, and `writeScopedSetting` cannot know which team that is —
    // a person may be in several. Check it here, where the team is verified.
    if (body.scope === 'user') {
      const teamId = await memberTeamId(prisma, organizationId, userId, body.teamId ?? undefined)
      if (!teamId) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
        return reply
      }
      const current = await resolveScopedSetting(prisma, { organizationId, teamId, userId }, key)
      if (isLockedAbove(current, 'user')) {
        sendApiError(reply, 409, SCOPED_SETTING_ERROR_CODES.LOCKED_ABOVE, lockExplanation(
          current.lockedAtScope as 'organization' | 'team',
        ))
        return reply
      }
    }

    try {
      const resolved = await writeScopedSetting(prisma, {
        key,
        locked: body.locked,
        organizationId,
        scope: body.scope,
        teamId: body.teamId ?? null,
        updatedByUserId: userId,
        userId: body.scope === 'user' ? userId : null,
        value: (body.value ?? null) as never,
      })
      // A scoped setting is policy: which level it was written at, and whether
      // it was locked against the levels below, is the part a later audit needs.
      // The value itself rides along redacted by key like any other metadata.
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'setting.scoped.written',
        resourceType: 'scoped_setting',
        resourceId: key,
        outcome: 'success',
        metadata: {
          locked: body.locked ?? false,
          scope: body.scope,
          setAtScope: resolved.setAtScope,
          ...(body.scope === 'team' && body.teamId ? { teamId: body.teamId } : {}),
        },
      })
      return createApiResponse(
        ResolvedSettingListSchema.parse({
          settings: [{
            ...resolved,
            canEdit: !isLockedAbove(resolved, body.scope),
            lockedHere: resolved.lockedAtScope === body.scope,
          }],
        }),
      )
    } catch (error) {
      if (error instanceof ScopedSettingError) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      throw error
    }
  })
}
