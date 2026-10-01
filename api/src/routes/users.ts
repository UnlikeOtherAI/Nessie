import type { FastifyInstance } from 'fastify'
import { freshTeamAuthority } from '@nessie/runtime'
import { isAdminActor } from '@nessie/schemas'

import { UserRecordSchema } from '../contracts/users-presence.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { sendAvatarImage, sendAvatarNotFound } from './avatar-response.js'
import { fetchUoaUserAvatar, resolveUoaAvatarSubject, UoaAvatarUnavailableError } from '../services/uoa-avatar.js'
import { listUsersForOrganization, toMemberDirectoryView, UoaIdentityMappingError } from '../services/users.js'
import { uoaIdentityDirectory, type UoaIdentityDirectory } from '../services/uoa-identity-directory.js'
import type { RouteDeps } from './types.js'

export const registerUserRoutes = (
  app: FastifyInstance, deps: RouteDeps,
  _identityDirectory: UoaIdentityDirectory = uoaIdentityDirectory,
): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps
  app.get('/api/users', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    try {
      const users = await listUsersForOrganization(prisma, actorContext.tenant.organizationId)
      await freshTeamAuthority()
      return createApiResponse(UserRecordSchema.array().parse(isAdminActor(actorContext)
        ? users : toMemberDirectoryView(users, actorContext.actor.actorId)))
    } catch (error) {
      if (!(error instanceof UoaIdentityMappingError)) throw error
      sendApiError(reply, 503, 'UOA_DIRECTORY_UNAVAILABLE', 'The current Team directory is unavailable.')
      return reply
    }
  })
  for (const [method, url] of [
    ['POST', '/api/users'], ['PATCH', '/api/users/:userId'],
    ['POST', '/api/users/:userId/deactivate'], ['POST', '/api/users/:userId/reactivate'],
  ] as const) app.route({ method, url, handler: async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireOrgAdmin(actor, reply)) return reply
    sendApiError(reply, 403, method === 'POST' && url === '/api/users'
      ? 'LOCAL_USER_CREATION_DISABLED' : 'LOCAL_MEMBERSHIP_MANAGEMENT_DISABLED',
      'Local account and membership management is unavailable.')
    return reply
  } })

  /**
   * Relay a member's UnlikeOtherAuthenticator avatar. UOA's avatar endpoint is
   * authenticated with a server-side domain-hash secret, so the browser cannot
   * fetch it directly; the API resolves the caller-visible UOA subject and
   * streams the bytes back.
   *
   * Any authenticated actor may read any avatar in their own organization —
   * avatars render everywhere, and the `ProductAccountLink` lookup is already
   * organization-scoped. A user who never linked (or a deployment with no UOA)
   * is a 404, which the client treats as "no such source" and falls through to
   * its provider/Gravatar/initials chain.
   */
  app.get('/api/users/:userId/avatar', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { userId } = request.params as { userId: string }
    const uoaSub = await resolveUoaAvatarSubject(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId,
    })

    let image = null
    try {
      image = uoaSub ? await fetchUoaUserAvatar(uoaSub) : null
    } catch (error) {
      if (error instanceof UoaAvatarUnavailableError) {
        request.log.warn({ err: error, userId }, 'uoa avatar relay failed')
        sendApiError(
          reply,
          502,
          'UOA_AVATAR_UNAVAILABLE',
          'The UnlikeOtherAI avatar service is temporarily unavailable',
        )
        return reply
      }
      throw error
    }

    if (!image) {
      return sendAvatarNotFound(reply, 'This user has no UnlikeOtherAI avatar')
    }
    await freshTeamAuthority()
    return sendAvatarImage(reply, image)
  })
}
