import type { PrismaClient } from '@prisma/client'
import {
  AdmissionAuthoritySchema, BindingSchema, CohortSchema, SourceAuthorizationRequestSchema,
  SourceDecisionSchema, requestHash, type MemorySourceDecision, type SourceAuthorizationRequest,
  type MemoryBinding, type MemorySource,
} from '@remember-ninja/learning'
import { resolveLiveEntitlementDecision, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { bindingMatchesActor, rememberActorIdentity, RememberAuthorityError,
  requireRememberLiveAuthority } from './remember-identity.js'
import { resolveLearningVerificationHash } from './learning-verification-proof.js'
import { mayProcessRememberSource } from './remember-processor-disclosure.js'
import { loadRememberSource, sourceFitsRememberAudience,
  type ExternalRememberSourceLoader } from './remember-sources.js'

/** Called only after the API verifies the fixed Remember signer and replay-protected request JWT. */
export const authorizeRememberSources = async (
  dependencies: {
    prisma: PrismaClient
    now?: () => number
    entitlementDeps?: ResolveLiveEntitlementsDeps
    liveAuthority?: typeof requireRememberLiveAuthority
    externalSourceLoader?: ExternalRememberSourceLoader
    authorizeProcessor?: (input: { processorId: string; binding: MemoryBinding; cohort: SourceAuthorizationRequest['cohort'];
      sources: readonly MemorySource[]; revisionSources: SourceAuthorizationRequest['revisionSources'];
      actorContext: AuthorizedActionContext }) => Promise<boolean>
  },
  untrustedRequest: SourceAuthorizationRequest,
): Promise<MemorySourceDecision> => {
  const input = SourceAuthorizationRequestSchema.parse(untrustedRequest)
  const { requestHash: suppliedHash, ...request } = input
  if (requestHash(request) !== suppliedHash) throw new RememberAuthorityError('request_hash_mismatch')
  const prisma = dependencies.prisma
  const now = (dependencies.now ?? Date.now)()
  const handle = await prisma.learningSourceGrant.findUnique({ where: { id: input.binding.grantId } })
  if (!handle || handle.checksRemaining <= 0 || handle.expiresAt.getTime() <= now
    || requestHash(BindingSchema.parse(handle.binding)) !== requestHash(input.binding)) {
    throw new RememberAuthorityError('source_handle_unavailable')
  }
  const actor = AuthorizedActionContextSchema.parse(handle.actorContext)
  if (!bindingMatchesActor(input.binding, actor)) throw new RememberAuthorityError('source_handle_identity_mismatch')
  const value = handle.request as { cohort?: unknown; endpoint?: unknown; forgetAuthorized?: unknown }
  const cohort = value.cohort ? CohortSchema.parse(value.cohort) : null
  if (requestHash(cohort) !== requestHash(input.cohort)) throw new RememberAuthorityError('cohort_mismatch')
  const { userId, identity, teamId } = rememberActorIdentity(actor)
  if (cohort && (cohort.organizationId !== identity.organizationId || cohort.agentId !== input.binding.agentId
    || (cohort.scope === 'personal' ? cohort.subject !== identity.subject : cohort.teamId !== identity.teamId))) {
    throw new RememberAuthorityError('cohort_authority_mismatch')
  }
  const consumedAt = (dependencies.now ?? Date.now)()
  const consumed = await prisma.learningSourceGrant.updateMany({
    where: { id: handle.id, checksRemaining: { gt: 0 }, expiresAt: { gt: new Date(consumedAt) } },
    data: { checksRemaining: { decrement: 1 }, lastCheckedAt: new Date(consumedAt) },
  })
  if (consumed.count !== 1) throw new RememberAuthorityError('source_handle_consumed')
  await (dependencies.liveAuthority ?? requireRememberLiveAuthority)(prisma, actor)
  let personalDestination = false
  if (input.binding.destinationId === `knowledge:${input.binding.agentId}`) {
    personalDestination = cohort?.scope !== 'shared'
  } else {
    const thread = await prisma.thread.findFirst({
      where: { id: input.binding.destinationId, channel: { organizationId: actor.tenant.organizationId,
        OR: [{ visibility: 'public' }, { members: { some: { userId } } }] } },
      select: { startedByUserId: true, channel: { select: {
        visibility: true, teamId: true, members: { select: { userId: true } },
      } } },
    })
    if (!thread) throw new RememberAuthorityError('destination_unavailable')
    personalDestination = thread.channel.visibility === 'private'
      && thread.channel.members.length > 0
      && thread.channel.members.every((member) => member.userId === userId)
    if (thread.channel.teamId !== teamId) {
      throw new RememberAuthorityError('destination_team_mismatch')
    }
  }
  const unique = new Map([...input.sources, ...input.revisionSources.flatMap((row) => row.sources)]
    .map((source) => [requestHash(source), source]))
  const contents = new Map<string, NonNullable<Awaited<ReturnType<typeof loadRememberSource>>>>()
  for (const [key, source] of unique) {
    const content = await loadRememberSource(prisma, source, input.binding, actor, dependencies.externalSourceLoader)
    if (content) contents.set(key, content)
  }
  const fits = (source: typeof input.sources[number], audience: typeof cohort) => {
    const content = contents.get(requestHash(source))
    if (content && !content.publicChannel && content.humanAuthorId !== null
      && content.humanAuthorId !== userId) return false
    return content && sourceFitsRememberAudience(content, {
      cohort: audience, localTeamId: teamId, localOrganizationId: actor.tenant.organizationId, personalDestination,
    })
  }
  const allowed = new Map(input.sources.filter((source) => fits(source, cohort))
    .map((source) => [requestHash(source), source]))
  const allowedRevisionIds = input.revisionSources.filter((row) => {
    if (row.cohort.organizationId !== identity.organizationId || row.cohort.agentId !== input.binding.agentId
      || (row.cohort.scope === 'personal'
        ? row.cohort.subject !== identity.subject : row.cohort.teamId !== identity.teamId)) return false
    if (!row.sources.every((source) => fits(source, row.cohort))) return false
    for (const source of row.sources) allowed.set(requestHash(source), source)
    return true
  }).map((row) => row.revisionId)
  const processorDisclosure = input.processorId !== null && allowed.size > 0
    && (await Promise.all([...allowed.keys()].map(key => mayProcessRememberSource(prisma, contents.get(key)!, {
      userId, organizationId: actor.tenant.organizationId, teamId,
    })))).every(Boolean)
  const mayProcess = processorDisclosure && Boolean(dependencies.authorizeProcessor
    && await dependencies.authorizeProcessor({ processorId: input.processorId!, binding: input.binding, cohort,
      sources: [...allowed.values()],
      revisionSources: input.revisionSources.filter(row => allowedRevisionIds.includes(row.revisionId)),
      actorContext: actor }))
  const verificationHash = await resolveLearningVerificationHash(prisma, { binding: input.binding,
    actorContext: actor, endpoint: (handle.request as { endpoint?: unknown }).endpoint,
    allowedSources: [...allowed.values()], allowedRevisionIds })
  let mayForget = false
  if (value.endpoint === 'forget' && value.forgetAuthorized === true && cohort) {
    if (cohort.scope === 'personal') mayForget = true
    else {
      const decision = await resolveLiveEntitlementDecision(prisma, { organizationId: actor.tenant.organizationId,
        userId, uoaIdentity: actor.actionContext.uoaIdentity }, dependencies.entitlementDeps)
      mayForget = decision.status === 'allowed' && decision.entitlements.kind === 'uoa'
        && decision.entitlements.organizationRole !== null
        && ['owner', 'admin'].includes(decision.entitlements.organizationRole)
        && decision.entitlements.teamIds.includes(teamId)
    }
  }
  const checkedAt = Math.floor((dependencies.now ?? Date.now)() / 1000)
  const expiresAt = Math.min(Math.floor(handle.expiresAt.getTime() / 1000), checkedAt + 30)
  if (expiresAt <= checkedAt) throw new RememberAuthorityError('source_handle_unavailable')
  return SourceDecisionSchema.parse({
    binding: input.binding, requestHash: input.requestHash, cohort,
    processorId: input.processorId,
    mayProcess, mayForget,
    allowedRevisionIds, allowedSources: [...allowed.values()],
    checkedAt, expiresAt,
    admission: handle.admission ? AdmissionAuthoritySchema.parse(handle.admission) : null,
    verificationHash,
  })
}
