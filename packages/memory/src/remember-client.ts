import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  AdmissionAuthoritySchema,
  BindingSchema,
  RememberLearningClient,
  requestHash, canonicalJson,
  type AdmissionAuthority, type Cohort,
} from '@remember-ninja/learning'
import {
  createUoaDelegatedIdentityService,
  loadUoaDelegatedIdentitySettings,
  pinnedFetch,
  signWithUoaConfigKey,
  type UoaDelegatedIdentityService,
  type UoaDelegatedIdentitySettings,
} from '@nessie/runtime'
import { assertExplicitAdmittedTeamTransaction } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { rememberActorIdentity, rememberAttribution, requireRememberLiveAuthority,
  RememberAuthorityError, freezeRememberActor } from './remember-identity.js'

export type RememberClientDependencies = {
  prisma: PrismaClient
  settings?: UoaDelegatedIdentitySettings | null
  delegation?: UoaDelegatedIdentityService
  baseUrl?: string
  audience?: string
  issuer?: string
  now?: () => number
  fetch?: ConstructorParameters<typeof RememberLearningClient>[0]['fetch']
  liveAuthority?: (actor: AuthorizedActionContext) => Promise<void>
}
export type RememberRequestContext = {
  actorContext: AuthorizedActionContext
  agentId: string
  runId: string | null
  destinationId: string
  admission?: AdmissionAuthority
  cohort?: Cohort
  forgetAuthorized?: boolean
}

export const createRememberLearningClient = (
  dependencies: RememberClientDependencies,
  context: RememberRequestContext,
): RememberLearningClient => {
  const settings = dependencies.settings ?? loadUoaDelegatedIdentitySettings()
  if (!settings) throw new RememberAuthorityError('signing_configuration_required')
  // Fail before any HTTP request. A no-IdP cohort never invents external IDs.
  const { identity, actor, teamId } = rememberActorIdentity(context.actorContext)
  const now = dependencies.now ?? Date.now
  const audience = dependencies.audience ?? process.env.REMEMBER_UOA_AUDIENCE ?? 'https://api.remember.ninja'
  const issuer = dependencies.issuer ?? process.env.REMEMBER_NESSIE_ISSUER ?? 'https://api.nessie.works'
  const delegation = dependencies.delegation ?? createUoaDelegatedIdentityService({
    prisma: dependencies.prisma, settings, fetchImpl: dependencies.fetch, now,
  })
  const checkAuthority = async (): Promise<void> => {
    await (dependencies.liveAuthority
      ? dependencies.liveAuthority(actor)
      : requireRememberLiveAuthority(dependencies.prisma, actor))
  }
  return new RememberLearningClient({
    baseUrl: dependencies.baseUrl ?? process.env.REMEMBER_API_URL ?? 'https://api.remember.ninja',
    beforeResult: checkAuthority,
    fetch: async (url, init) => {
      await checkAuthority()
      const response = await (dependencies.fetch ?? pinnedFetch)(url, init)
      await checkAuthority()
      return response
    },
    headers: async ({ endpoint, operation, body }): Promise<Record<string, string>> => {
      const seconds = Math.floor(now() / 1000)
      const bodyHash = requestHash({ endpoint, body })
      await checkAuthority()
      if (operation === 'memory.maintain') {
        const value = body as { cohort?: { organizationId: string }; organizationId?: string;
          reviewId?: string; epoch?: number; eventId?: string }
        const organizationId = value.cohort?.organizationId ?? value.organizationId
        if (organizationId !== identity.organizationId) throw new RememberAuthorityError('maintenance_scope_mismatch')
        const eventId = value.eventId ?? `${value.reviewId}:${value.epoch}:${endpoint}`
        return { 'X-Nessie-Memory-Maintenance': signWithUoaConfigKey(settings, {
          iss: issuer, aud: audience, sub: 'nessie-memory-maintenance',
          iat: seconds, exp: seconds + 30, jti: randomUUID(),
          organizationId, eventId, endpoint, scope: 'memory.maintain', bodyHash,
        }) }
      }
      if (operation !== 'memory.read' && operation !== 'memory.write') {
        throw new RememberAuthorityError('unsupported_operation')
      }
      const binding = BindingSchema.parse({
        subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
        tokenVersion: identity.tokenVersion, localOrganizationId: actor.tenant.organizationId,
        localTeamId: teamId, agentId: context.agentId, requestId: actor.actionContext.requestId,
        runId: context.runId, destinationId: context.destinationId, operation, bodyHash, grantId: randomUUID(),
      })
      const delegated = await delegation.requestHeaders(
        rememberAttribution(actor, context.agentId, context.runId),
        { accountLinkProductSlug: 'nessie', audience, delegationScope: operation,
          requireUoaIdentity: true, requireActiveTeam: true },
      )
      await checkAuthority()
      const token = delegated['X-UOA-Delegation']
      if (!token) throw new RememberAuthorityError('delegation_required')
      const admission = context.admission ? AdmissionAuthoritySchema.parse(context.admission) : null
      const value = body as { cohort?: unknown }
      await dependencies.prisma.$transaction(async (tx) => {
        assertExplicitAdmittedTeamTransaction()
        await tx.learningSourceGrant.create({ data: {
          id: binding.grantId, binding: binding as Prisma.InputJsonObject,
          actorContext: freezeRememberActor(actor) as Prisma.InputJsonObject,
          ...(admission ? { admission: admission as Prisma.InputJsonObject } : {}),
          request: { endpoint, cohort: value.cohort ?? context.cohort ?? null,
            forgetAuthorized: endpoint === 'forget' && context.forgetAuthorized === true } as Prisma.InputJsonObject,
          expiresAt: new Date((seconds + 30) * 1000),
        } })
        const captured = await tx.$queryRaw<Array<{ captured: boolean }>>`
          SELECT security.capture_original_learning_callback(
            ${JSON.stringify({ grantId: binding.grantId, canonicalBinding: canonicalJson(binding) })}::jsonb
          ) AS captured`
        if (captured[0]?.captured !== true) throw new RememberAuthorityError('original_source_capture_required')
      })
      await checkAuthority()
      return {
        'X-UOA-Delegation': token,
        'X-Nessie-Memory-Context': signWithUoaConfigKey(settings, {
          iss: issuer, aud: audience, sub: identity.subject, iat: seconds, exp: seconds + 30,
          jti: randomUUID(), binding,
        }),
      }
    },
  })
}
