import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { SecretLoginFieldsInputSchema } from '@nessie/schemas'
import type { UoaRosterDeps } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { prepareSecretVaultAuthority, SecretVaultAuthorityError } from '../services/secret-vault-authority/context.js'
import {
  canManageSecret,
  findLockAboveScope,
  lockSecretCreation,
  SECRET_NAME_PATTERN,
  SecretVaultAdmissionError,
} from '../services/secret-vault-write.js'
import { findSecretInTeam, publicSecret, secretIsLive } from './secret-route-common.js'
import type { RouteDeps } from './types.js'

export const UpdateSecretBodySchema = z.object({
  name: z.string().trim().min(1).max(120).regex(SECRET_NAME_PATTERN, 'Use an environment-variable-style name.').optional(),
  description: z.union([z.null(), z.string().trim().max(1_000)]).optional(),
}).merge(SecretLoginFieldsInputSchema).strict()
  .refine((body) => Object.values(body).some((value) => value !== undefined), 'Change at least one detail.')

type Changes = { name?: string } & Partial<Record<'description' | 'userName' | 'webAddress' | 'note', string | null>>

/**
 * `PATCH /api/v1/workflows/secrets/:reference`: a secret's name, description and login
 * details, changed by somebody who may manage it, without its value — a new
 * value stays `POST …/rotate`. The vault is not touched: none of these is
 * sent there. Audited with the names of the fields that changed, never their
 * contents, in the same transaction as the change.
 */
export const registerSecretUpdateRoute = (app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps): void => {
  const { prisma, requireActorContext } = deps
  app.patch('/api/v1/workflows/secrets/:reference', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (actorContext.actor.actorType !== 'user') {
      sendApiError(reply, 403, 'SECRET_HUMAN_ONLY', 'Only a signed-in person can manage a secret.')
      return reply
    }
    const body = parseInput(UpdateSecretBodySchema, request.body, reply)
    if (!body) return reply
    const { reference } = routeParams(request.params, 'reference')
    const authority = await prepareSecretVaultAuthority(prisma, actorContext, { fresh: true, rosterDeps })
    const secret = await findSecretInTeam(prisma, authority, actorContext.tenant.organizationId, reference)
    if (!secret) {
      sendApiError(reply, 404, 'SECRET_NOT_FOUND', 'Secret not found.')
      return reply
    }
    if (!await canManageSecret({ authority, secret, permission: 'manage', prisma })) {
      sendApiError(reply, 403, 'SECRET_MANAGE_DENIED', 'You cannot manage this secret.')
      return reply
    }
    if (!secretIsLive(secret)) {
      sendApiError(reply, 409, 'SECRET_NOT_ACTIVE', 'This secret is no longer in use.')
      return reply
    }
    const changes: Changes = {}
    if (body.name !== undefined && body.name !== secret.name) changes.name = body.name
    for (const key of ['description', 'userName', 'webAddress', 'note'] as const) {
      const next = body[key]
      if (next !== undefined && next !== secret[key]) changes[key] = next
    }
    if (Object.keys(changes).length === 0) return createApiResponse(publicSecret(secret, true))
    const renamed = changes.name ?? null
    let updated
    try {
      updated = await prisma.$transaction(async (tx) => {
        if (renamed) {
          // A rename is a write of the new name: it serialises with creates and obeys a lock above.
          await lockSecretCreation(tx, authority, renamed)
          const lock = await findLockAboveScope({ authority, prisma: tx, name: renamed,
            scopeId: secret.scopeId, scopeType: secret.scopeType })
          if (lock) throw new SecretVaultAdmissionError(409, 'SECRET_LOCKED_ABOVE',
            `"${renamed}" is locked at the ${lock.scopeType} level and cannot be overridden here.`)
        }
        if (!await canManageSecret({ authority, secret, permission: 'manage', prisma: tx })) {
          throw new SecretVaultAuthorityError()
        }
        const row = await tx.secret.update({ where: { id: secret.id }, data: changes })
        await writeAuditEntryInTransaction(tx, {
          organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId ?? null,
          actorType: 'user', actorId: actorContext.actor.actorId, action: 'secret.updated',
          resourceType: 'secret', resourceId: secret.id, outcome: 'success',
          metadata: { reference: secret.reference, fields: Object.keys(changes).sort() },
          requestId: actorContext.actionContext.requestId, ipAddress: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
        })
        return row
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        sendApiError(reply, 409, 'SECRET_NAME_TAKEN', 'Another secret here already has that name.', 'name')
        return reply
      }
      throw error
    }
    return createApiResponse(publicSecret(updated, true))
  })
}
