import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { SecretRecordSchema } from '../contracts/secrets.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  InfisicalVault,
  InfisicalVaultError,
  type InfisicalSecretNamespace,
} from '../services/infisical-vault.js'
import {
  canManageSecret,
  admitSecretCreation,
  assertSameSecretCreationScope,
  lockSecretCreation,
  secretInTeamWhere,
  SecretVaultAdmissionError,
  putSecretInVault,
  secretsVisibleToActor,
  SecretScopeSchema,
  vaultSecretName,
} from '../services/secret-vault-write.js'
import type { RouteDeps } from './types.js'
import type { UoaRosterDeps } from '@nessie/team-admin'
import { prepareSecretVaultAuthority, SecretVaultAuthorityError,
  readSecretVaultAuthority } from '../services/secret-vault-authority/context.js'
import { prepareSecretGrantTarget, consumeSecretGrantTarget } from '../services/secret-vault-authority/grant-target.js'

const CreateSecretBodySchema = z.object({
  name: z.string().trim().min(1).max(120).regex(/^[A-Z][A-Z0-9_]*$/, 'Use an environment-variable-style name.'),
  value: z.string().min(1).max(65_536),
  description: z.string().trim().max(1_000).optional(),
  provider: z.string().trim().max(120).optional(),
  scopeType: SecretScopeSchema,
  scopeId: z.string().uuid().optional(),
  /**
   * Stop every narrower scope overriding this name. Meaningless at `personal`
   * — nothing sits below a person — and refused there rather than silently
   * stored, so the switch the form shows and the row the database holds cannot
   * disagree.
   */
  locked: z.boolean().optional(),
  expiresAt: z.string().datetime().optional(),
}).strict()

const RotateSecretBodySchema = z.object({ value: z.string().min(1).max(65_536) }).strict()

const GrantSecretBodySchema = z.object({
  principalType: z.enum(['user', 'agent', 'team', 'project', 'organization']),
  principalId: z.string().uuid().optional(),
  principalUoaSubject: z.string().min(1).max(1_024).optional(),
  permissions: z.array(z.enum(['use', 'reveal', 'manage', 'delegate'])).min(1),
  expiresAt: z.string().datetime().optional(),
}).strict().refine(body => body.principalType === 'user'
  ? Boolean(body.principalId || body.principalUoaSubject)
  : Boolean(body.principalId) && body.principalUoaSubject === undefined)

const publicSecret = (secret: {
  reference: string
  name: string
  description: string | null
  provider: string | null
  scopeType: string
  scopeId: string
  locked: boolean
  rotatedAt: Date | null
  expiresAt: Date | null
  status: string
  createdAt: Date
  updatedAt: Date
}) => SecretRecordSchema.parse({
  reference: secret.reference,
  name: secret.name,
  description: secret.description,
  provider: secret.provider,
  scopeType: secret.scopeType,
  scopeId: secret.scopeId,
  locked: secret.locked,
  rotatedAt: secret.rotatedAt?.toISOString() ?? null,
  expiresAt: secret.expiresAt?.toISOString() ?? null,
  status: secret.status,
  createdAt: secret.createdAt.toISOString(),
  updatedAt: secret.updatedAt.toISOString(),
})

const sendVaultError = (reply: Parameters<typeof sendApiError>[0], error: unknown): boolean => {
  if (!(error instanceof InfisicalVaultError)) return false
  sendApiError(
    reply,
    error.code === 'NOT_CONFIGURED' ? 503 : 502,
    error.code === 'NOT_CONFIGURED' ? 'SECRETS_NOT_CONFIGURED' : 'VAULT_UNAVAILABLE',
    error.message,
  )
  return true
}

/** Metadata-only human control plane. Agents have no reveal endpoint. */
export const registerSecretRoutes = (
  parent: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps = {},
): void => {
  void parent.register(async app => {
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof SecretVaultAuthorityError) return sendApiError(reply, error.status,
        error.status === 503 ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'UOA_ACCESS_REVOKED', error.message)
      if (error instanceof SecretVaultAdmissionError) {
        return sendApiError(reply, error.status, error.code, error.message)
      }
      throw error
    })
    const { prisma, requireActorContext } = deps

    app.get('/api/secrets', async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const authority = await prepareSecretVaultAuthority(prisma, actorContext, { rosterDeps })
      const secrets = await secretsVisibleToActor({ authority, prisma })
      await readSecretVaultAuthority(prisma, authority)
      reply.header('cache-control', 'no-store')
      return createApiResponse(secrets.map(publicSecret))
    })

    app.post('/api/secrets', async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      if (actorContext.actor.actorType !== 'user') {
        sendApiError(reply, 403, 'SECRET_HUMAN_ONLY', 'Only a signed-in person can save a secret.')
        return reply
      }
      const body = parseInput(CreateSecretBodySchema, request.body, reply)
      if (!body) return reply
      const authority = await prepareSecretVaultAuthority(prisma, actorContext, { fresh: true, rosterDeps })
      const scope = await admitSecretCreation({
        authority, prisma, name: body.name,
        ...(body.scopeId === undefined ? {} : { scopeId: body.scopeId }),
        scopeType: body.scopeType,
      })
      if (body.locked && body.scopeType === 'personal') {
        sendApiError(
          reply,
          400,
          'SECRET_LOCK_SCOPE_INVALID',
          'A personal secret has nothing below it to lock.',
        )
        return reply
      }

      const namespace: InfisicalSecretNamespace = {
        organizationId: actorContext.tenant.organizationId,
        scopeId: scope.scopeId,
        scopeType: body.scopeType,
      }
      let written: Awaited<ReturnType<typeof putSecretInVault>>
      try {
        written = await putSecretInVault({
          ...(body.description === undefined ? {} : { description: body.description }),
          namespace,
          value: body.value,
        })
      } catch (error) {
        if (sendVaultError(reply, error)) return reply
        throw error
      }
      const { reference, vaultReference } = written
      let secret
      try {
        const finalAuthority = await prepareSecretVaultAuthority(prisma, actorContext, { fresh: true, rosterDeps })
        secret = await prisma.$transaction(async tx => {
          await lockSecretCreation(tx, finalAuthority, body.name)
          const finalScope = await admitSecretCreation({ authority: finalAuthority, prisma: tx, name: body.name,
            scopeId: scope.scopeId, scopeType: body.scopeType })
          assertSameSecretCreationScope(scope, finalScope)
          return tx.secret.create({
            data: {
              createdById: actorContext.actor.actorId,
              description: body.description,
              expiresAt: body.expiresAt ? new Date(body.expiresAt) : undefined,
              locked: body.locked ?? false,
              name: body.name,
              organizationId: actorContext.tenant.organizationId,
              provider: body.provider,
              reference,
              scopeId: scope.scopeId,
              scopeType: body.scopeType,
              ownerUoaSubject: finalScope.ownerUoaSubject,
              vaultReference,
            },
          })
        })
      } catch (error) {
        // Never retain a usable vault value when its Nessie metadata row failed.
        await written.rollback()
        throw error
      }
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'secret.created',
        resourceId: secret.id,
        resourceType: 'secret',
        outcome: 'success',
        metadata: { locked: secret.locked, reference: secret.reference, scopeType: secret.scopeType },
      })
      return reply.code(201).send(createApiResponse(publicSecret(secret)))
    })

    app.post('/api/secrets/:reference/rotate', async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      if (actorContext.actor.actorType !== 'user') {
        sendApiError(reply, 403, 'SECRET_HUMAN_ONLY', 'Only a signed-in person can manage a secret.')
        return reply
      }
      const body = parseInput(RotateSecretBodySchema, request.body, reply)
      if (!body) return reply
      const authority = await prepareSecretVaultAuthority(prisma, actorContext, { fresh: true, rosterDeps })
      const secret = await prisma.secret.findFirst({
        where: {
          organizationId: actorContext.tenant.organizationId,
          reference: (request.params as { reference: string }).reference,
          AND: [await secretInTeamWhere({
            authority, prisma,
          })],
        },
      })
      if (!secret) {
        sendApiError(reply, 404, 'SECRET_NOT_FOUND', 'Secret not found.')
        return reply
      }
      const canManage = await canManageSecret({ authority, secret, permission: 'manage', prisma })
      if (!canManage) {
        sendApiError(reply, 403, 'SECRET_MANAGE_DENIED', 'You cannot manage this secret.')
        return reply
      }
      const namespace: InfisicalSecretNamespace = {
        organizationId: secret.organizationId,
        scopeId: secret.scopeId,
        scopeType: secret.scopeType,
      }
      try {
        await new InfisicalVault().replace({
          name: vaultSecretName(secret.reference),
          namespace,
          value: body.value,
        })
      } catch (error) {
        if (sendVaultError(reply, error)) return reply
        throw error
      }
      const rotated = await prisma.$transaction(async tx => {
        if (!await canManageSecret({ authority, secret, permission: 'manage', prisma: tx })) {
          throw new SecretVaultAuthorityError()
        }
        return tx.secret.update({
          where: { id: secret.id }, data: { rotatedAt: new Date(), status: 'active' },
        })
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'secret.rotated',
        resourceId: secret.id,
        resourceType: 'secret',
        outcome: 'success',
        metadata: { reference: secret.reference },
      })
      return createApiResponse(publicSecret(rotated))
    })

    app.post('/api/secrets/:reference/revoke', async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      if (actorContext.actor.actorType !== 'user') {
        sendApiError(reply, 403, 'SECRET_HUMAN_ONLY', 'Only a signed-in person can manage a secret.')
        return reply
      }
      const authority = await prepareSecretVaultAuthority(prisma, actorContext, { fresh: true, rosterDeps })
      const secret = await prisma.secret.findFirst({
        where: {
          organizationId: actorContext.tenant.organizationId,
          reference: (request.params as { reference: string }).reference,
          AND: [await secretInTeamWhere({
            authority, prisma,
          })],
        },
      })
      if (!secret) {
        sendApiError(reply, 404, 'SECRET_NOT_FOUND', 'Secret not found.')
        return reply
      }
      const canManage = await canManageSecret({ authority, secret, permission: 'manage', prisma })
      if (!canManage) {
        sendApiError(reply, 403, 'SECRET_MANAGE_DENIED', 'You cannot manage this secret.')
        return reply
      }
      const namespace: InfisicalSecretNamespace = {
        organizationId: secret.organizationId,
        scopeId: secret.scopeId,
        scopeType: secret.scopeType,
      }
      try {
        await new InfisicalVault().remove({ name: vaultSecretName(secret.reference), namespace })
      } catch (error) {
        if (sendVaultError(reply, error)) return reply
        throw error
      }
      const revoked = await prisma.$transaction(async tx => {
        if (!await canManageSecret({ authority, secret, permission: 'manage', prisma: tx })) {
          throw new SecretVaultAuthorityError()
        }
        return tx.secret.update({ where: { id: secret.id }, data: { status: 'revoked' } })
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'secret.revoked',
        resourceId: secret.id,
        resourceType: 'secret',
        outcome: 'success',
        metadata: { reference: secret.reference },
      })
      return createApiResponse(publicSecret(revoked))
    })

    app.post('/api/secrets/:reference/grants', async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      if (actorContext.actor.actorType !== 'user') {
        sendApiError(reply, 403, 'SECRET_HUMAN_ONLY', 'Only a signed-in person can manage a secret.')
        return reply
      }
      const body = parseInput(GrantSecretBodySchema, request.body, reply)
      if (!body) return reply
      if (body.principalType === 'agent' && body.permissions.some((permission) => permission !== 'use')) {
        sendApiError(
          reply,
          400,
          'AGENT_SECRET_PERMISSION_FORBIDDEN',
          'Agents may receive USE permission only; they can never reveal, manage, or delegate secrets.',
        )
        return reply
      }
      const authority = await prepareSecretVaultAuthority(prisma, actorContext, { fresh: true, rosterDeps })
      const secret = await prisma.secret.findFirst({
        where: {
          organizationId: actorContext.tenant.organizationId,
          reference: (request.params as { reference: string }).reference,
          AND: [await secretInTeamWhere({
            authority, prisma,
          })],
        },
      })
      if (!secret) {
        sendApiError(reply, 404, 'SECRET_NOT_FOUND', 'Secret not found.')
        return reply
      }
      const canDelegate = await canManageSecret({ authority, secret, permission: 'delegate', prisma })
      if (!canDelegate) {
        sendApiError(reply, 403, 'SECRET_DELEGATE_DENIED', 'You cannot delegate access to this secret.')
        return reply
      }
      const target = await prepareSecretGrantTarget({
        authority, prisma, rosterDeps,
        ...(body.principalId ? { principalId: body.principalId } : {}),
        ...(body.principalUoaSubject ? { principalUoaSubject: body.principalUoaSubject } : {}),
        principalType: body.principalType,
      })
      if (!target) {
        sendApiError(reply, 400, 'SECRET_GRANT_PRINCIPAL_INVALID', 'The grant target is not in this team.')
        return reply
      }
      const grant = await prisma.$transaction(async tx => {
        const principal = await consumeSecretGrantTarget(tx, authority, target)
        if (!principal || !await canManageSecret({ authority, prisma: tx, secret, permission: 'delegate' })) {
          throw new SecretVaultAuthorityError()
        }
        return tx.secretGrant.upsert({
          where: {
            secretId_principalType_principalId: {
              principalId: principal.principalId,
              principalType: body.principalType,
              secretId: secret.id,
            },
          },
          create: {
            ...principal,
            permissions: body.permissions,
            createdById: actorContext.actor.actorId,
            expiresAt: body.expiresAt ? new Date(body.expiresAt) : undefined,
            secretId: secret.id,
          },
          update: {
            principalUoaSubject: principal.principalUoaSubject,
            expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
            permissions: body.permissions,
          },
        })
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'secret.access_granted',
        resourceId: secret.id,
        resourceType: 'secret',
        outcome: 'success',
        metadata: { principalType: grant.principalType, reference: secret.reference },
      })
      return createApiResponse({ ...grant, expiresAt: grant.expiresAt?.toISOString() ?? null })
    })
  })
}
