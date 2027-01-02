import { currentDirectPageShare } from '../pa-tools/knowledge-direct-page-share.js'
import { authorizeNativeFinanceSource } from './finance-native-source.js'
import { authorizeMemorySource } from './memory-source-authority.js'
import { authorizeEmailSourceReceipt } from './email-source-receipt.js'
import { hashJsonValue } from '@deep/agent'
import { channelInTeamWhere, readTeamSectionPolicy } from '@nessie/db'
import {
  DEV_SECTION_SCOPE, partitionByDisclosure, resolveRoomSharedMessages, viewerSatisfiesBasis,
} from '@nessie/runtime'
import { canReadKnowledgePageVersion, canReadSpace, createNativeKnowledgeProvider,
  knowledgeVersionBodyHolds, loadSpaceViewer, preparePublishedBodyDisclosureRead } from '@nessie/knowledge'
import { authorizePublishedPlatformSkillVersion, assertAgentSkillAllowed } from '@nessie/knowledge'
import { BasisScopeSchema, PrivateConversationSourceSchema } from './disclosure-basis.js'
import { onProofUnavailable, resolveDisclosureViewer } from './disclosure-viewer.js'
import type { ContextSourceReceipt } from './context-state-store.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'
import { authorizeGoalRevisionReceipt } from './context-goal-archive.js'
import { contextSourceReceiptHash, sourceReceiptFromSink } from './context-source-receipt.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import { buildSpaceViewerPrincipal, resolveEffectiveUserId } from '../pa-tools/access.js'
import { authorizeRunSkillMetadata } from './run-skill-index.js'

// An explicit refusal is distinct from a lookup that never returned a decision.
export class ContextSourceDenied extends Error {}

export const currentContextSourceReceipt = (context: RunContext): ContextSourceReceipt =>
  sourceReceiptFromSink(`run-source:${context.run.id}`, context.consumedSources)

const VERSION_CHECK_CONCURRENCY = 8

async function runBounded<T>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return
  if (items.length === 1) { await fn(items[0]!); return }
  let index = 0
  let deniedError: ContextSourceDenied | undefined
  let firstError: unknown
  let hasFirstError = false
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!deniedError && index < items.length) {
      const current = index++
      try {
        await fn(items[current]!)
      } catch (error) {
        if (error instanceof ContextSourceDenied) {
          deniedError ??= error
        } else if (!hasFirstError) {
          firstError = error
          hasFirstError = true
        }
      }
    }
  })
  await Promise.all(workers)
  if (deniedError) throw deniedError
  if (hasFirstError) throw firstError
}

export type ContextAuthoritySession = {
  authorize: (
    receipts: readonly ContextSourceReceipt[],
    onAuthorizedRole?: (role: string | null) => void,
  ) => Promise<void>
}

/**
 * Resolve live UOA entitlements, disclosure viewer, and knowledge space viewer once
 * for a single tool/provider boundary, deduplicating repeated version & space lookups
 * across cumulative receipts within that exact call.
 */
export const createContextAuthoritySession = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
): Promise<ContextAuthoritySession> => {
  await context.assertHumanAuthority?.()
  const principalContext = { actorContext: payload.actorContext, agentId: context.agent.id }
  const effectiveUserId = resolveEffectiveUserId(principalContext)
  const liveEntitlements = effectiveUserId ? await resolveRunLiveEntitlements(deps.prisma, {
    organizationId: context.channel.organizationId, userId: effectiveUserId,
    actorContext: payload.actorContext,
    uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
  }) : undefined
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  const dev = { scopeType: DEV_SECTION_SCOPE, scopeId: teamId }
  const provider = createNativeKnowledgeProvider(deps.prisma)
  const spaceCache = new Map<string, ReturnType<typeof provider.getSpace>>()
  const getSpace = (spaceId: string) => {
    let cached = spaceCache.get(spaceId)
    if (!cached) {
      cached = provider.getSpace(context.channel.organizationId, spaceId)
      spaceCache.set(spaceId, cached)
    }
    return cached
  }
  const checkedSkills = new Set<string>()
  const checkedMessages = new Set<string>()
  const checkedKnowledge = new Set<string>()
  const checkedOther = new Set<string>()
  let cachedSpaceViewer: Awaited<ReturnType<typeof loadSpaceViewer>> | undefined
  let cachedOwnBuildRead: Promise<Awaited<ReturnType<typeof resolveDisclosureViewer>> | null> | undefined
  let cachedViewerKey: string | undefined
  let cachedViewer: Awaited<ReturnType<typeof resolveDisclosureViewer>> | undefined

  const resolveViewerFor = async (receipts: readonly ContextSourceReceipt[]) => {
    const extraBasis = effectiveUserId ? receipts.flatMap(r => r.basis) : undefined
    const key = extraBasis ? hashJsonValue(extraBasis) : ''
    if (cachedViewer && cachedViewerKey === key && cachedSpaceViewer) {
      return { viewer: cachedViewer, spaceViewer: cachedSpaceViewer, viewerKey: key }
    }
    const [viewer, spaceViewer] = await Promise.all([
      resolveDisclosureViewer(
        deps.prisma, payload, context.channel.organizationId, teamId, liveEntitlements, extraBasis,
      ),
      cachedSpaceViewer
        ? Promise.resolve(cachedSpaceViewer)
        : loadSpaceViewer(deps.prisma, context.channel.organizationId, buildSpaceViewerPrincipal(principalContext), {
            effectiveUserId, liveEntitlements, teamId,
          }),
    ])
    cachedViewer = viewer
    cachedViewerKey = key
    cachedSpaceViewer = spaceViewer
    return { viewer, spaceViewer, viewerKey: key }
  }

  const resolveOwnBuildRead = (viewer: Awaited<ReturnType<typeof resolveDisclosureViewer>>) => {
    if (!cachedOwnBuildRead) {
      cachedOwnBuildRead = (async () => (
        viewer.kind === 'agent' && viewer.agentId === context.agent.id
        && context.run.triggerId && context.run.triggerDeliveryId
        && viewer.scopes.some(scope => scope.scopeType === 'team' && scope.scopeId === teamId)
        && (await readTeamSectionPolicy(deps.prisma, teamId)).defaults.includes('dev')
          ? { ...viewer, scopes: [...viewer.scopes, dev] } : null
      ))()
    }
    return cachedOwnBuildRead
  }

  const authorize = async (
    receipts: readonly ContextSourceReceipt[],
    onAuthorizedRole?: (role: string | null) => void,
  ): Promise<void> => {
    const { viewer, spaceViewer, viewerKey } = await resolveViewerFor(receipts)
    if (viewer.kind === 'denied') throw new ContextSourceDenied('Context authority was revoked')
    const needsDev = receipts.some(receipt => receipt.basis.some(scope =>
      scope.scopeType === dev.scopeType && scope.scopeId === teamId))
    const ownBuildRead = needsDev ? await resolveOwnBuildRead(viewer) : null

    for (const receipt of receipts) {
      await authorizeGoalRevisionReceipt(deps, payload, context, receipt)
      const basis = BasisScopeSchema.array().parse(receipt.basis)
      const privateSources = PrivateConversationSourceSchema.array().parse(receipt.privateSources)
      // Unknown authors constrain disclosure; reading still requires current access to every source channel.
      if (receipt.source.version !== '1'
        || receipt.source.hash !== contextSourceReceiptHash({ ...receipt, basis, privateSources })
        || privateSources.some(source =>
          !basis.some(scope => scope.scopeType === 'channel' && scope.scopeId === source.sourceChannelId))) {
        throw new Error('A retained context source was revoked or cannot be traced')
      }
      const shared = receipt.versions.filter(source => source.sharedIntoChannelId)
      const sharedMessages = shared.length ? await deps.prisma.message.findMany({ where: {
        id: { in: shared.map(source => source.id) }, thread: { channelId: context.channel.id },
      }, include: { basisScopes: true, disclosureSources: true } }) : []
      const grants = shared.length ? await resolveRoomSharedMessages(deps.prisma, {
        channelId: context.channel.id, organizationId: context.channel.organizationId,
        sourceActor: payload.actorContext,
        ...(context.conversationReturn ? { onGranterProofUnavailable: onProofUnavailable } : {}),
        messages: sharedMessages.map(message => ({ agentId: message.agentId, basis: message.basisScopes,
          disclosureSources: message.disclosureSources, messageId: message.id })),
      }) : new Map<string, string>()
      if (shared.some(source => source.sharedIntoChannelId !== context.channel.id
        || grants.get(source.id) !== source.sharedByUserId
        || hashJsonValue(sharedMessages.find(message => message.id === source.id)?.content) !== source.hash)) {
        throw new ContextSourceDenied('A retained conversation share was revoked')
      }
      const impliedByShares = new Set(receipt.sharedScopes.map(scope => `${scope.scopeType}:${scope.scopeId}`))
      const pageShareIds = new Set(receipt.versions.flatMap(source =>
        source.kind === 'knowledge_version' && source.knowledgePageShare ? [source.knowledgePageShare.id] : []))
      // Only a version-bound share can be satisfied below. Other basis rows still require ordinary viewer reach.
      const ordinaryBasis = basis.filter(scope =>
        scope.scopeType !== 'knowledge_page_share' || !pageShareIds.has(scope.scopeId))
      const sourceViewer = ownBuildRead && receipt.source.id === `run-source:${context.run.id}:${receipt.source.hash}`
        ? ownBuildRead : viewer
      if (!viewerSatisfiesBasis(ordinaryBasis, sourceViewer, shared.length ? impliedByShares : new Set())) {
        throw new ContextSourceDenied('A retained context source was revoked or cannot be traced')
      }
      const versions = receipt.versions ?? []
      await runBounded(versions, VERSION_CHECK_CONCURRENCY, async source => {
        if (source.kind === 'finance_native') {
          const key = hashJsonValue(source)
          if (checkedOther.has(key)) return
          await authorizeNativeFinanceSource(deps, payload, context, source)
          checkedOther.add(key)
          return
        }
        if (source.kind === 'thought' || source.kind === 'remember_revision') {
          const key = hashJsonValue(source)
          if (checkedOther.has(key)) return
          await authorizeMemorySource(deps, payload, context, source)
          checkedOther.add(key)
          return
        }
        if (source.kind === 'email_message') {
          const key = hashJsonValue(source)
          if (checkedOther.has(key)) return
          await authorizeEmailSourceReceipt(deps.prisma, payload, context, source)
          checkedOther.add(key)
          return
        }
        if (source.kind === 'platform_skill_release' || source.kind === 'platform_skill_version') {
          const key = JSON.stringify([source.kind, source.id, source.version, source.hash])
          if (checkedSkills.has(key)) return
          if (source.kind === 'platform_skill_release') {
            await authorizeRunSkillMetadata(deps.prisma, context, source)
            checkedSkills.add(key)
            return
          }
          await authorizePublishedPlatformSkillVersion(deps.prisma, source)
          const version = await deps.prisma.platformSkillVersion.findUnique({ where: { id: source.id },
            select: { page: { select: { skillId: true } } } })
          if (!version) throw new Error('A retained platform skill is unavailable')
          if (context.admittedSkillReleases
            && context.admittedSkillReleases[version.page.skillId] !== source.version) {
            throw new Error('A retained platform skill was not admitted at this release')
          }
          await assertAgentSkillAllowed(deps.prisma, context.agent.id, version.page.skillId, context.admittedSkillIds)
          checkedSkills.add(key)
          return
        }
        if (source.kind === 'message' && !source.sharedIntoChannelId) {
          const key = JSON.stringify([source.id, source.hash, viewerKey])
          if (checkedMessages.has(key)) return
          const message = await deps.prisma.message.findFirst({ where: { id: source.id, deletedAt: null,
            thread: { channel: { organizationId: context.channel.organizationId,
              ...channelInTeamWhere(context.channel.owningTeamId ?? context.channel.teamId, null) } } },
          include: { basisScopes: true, disclosureSources: true } })
          if (!message || hashJsonValue(message.content) !== source.hash
            || partitionByDisclosure([message], viewer).visible.length !== 1) {
            throw new ContextSourceDenied('An admitted conversation source was revoked or changed')
          }
          checkedMessages.add(key)
          return
        }
        if (source.kind !== 'knowledge_version') return
        const share = source.knowledgePageShare
        const hasShareBasis = Boolean(share && basis.some(scope =>
          scope.scopeType === 'knowledge_page_share' && scope.scopeId === share.id))
        const key = JSON.stringify([source.id, source.version, source.hash, source.knowledgeSpaceId ?? null,
          source.disclosureGrantId ?? null, share?.id ?? null, share?.teamId ?? null, hasShareBasis,
          viewerKey])
        if (checkedKnowledge.has(key)) return
        const row = await deps.prisma.knowledgePageVersion.findUnique({ where: { id: source.id },
          include: { page: true, basisScopes: true, disclosureSources: true } })
        const space = row && await getSpace(row.page.spaceId)
        let releasedBody = false
        if (source.disclosureGrantId && row) {
          if (context.emailTriggerReply && context.emailTriggerReply.scope.projectId !== row.page.projectId) {
            throw new Error('An admitted project body is outside this reviewed email scope')
          }
          const readRelease = await preparePublishedBodyDisclosureRead(deps.prisma, {
            organizationId: context.channel.organizationId, versionId: source.id, viewer,
          })
          const release = await readRelease(deps.prisma)
          if (release?.id !== source.disclosureGrantId) throw new Error('An admitted document body share was revoked')
          releasedBody = true
        }
        const liveShare = share && row && space && !row.page.deletedAt && viewer.kind === 'user'
          ? await currentDirectPageShare(deps.prisma, payload.actorContext, spaceViewer, space,
            { ...row.page, deletedAt: null })
          : null
        const homeReadable = share ? liveShare?.id === share.id && liveShare.teamId === share.teamId
          && source.knowledgeSpaceId === space?.id && hasShareBasis
          : space && canReadSpace(space, spaceViewer)
        if (!row || !space || row.page.deletedAt || !homeReadable
          || source.knowledgeSpaceId !== undefined && row.page.spaceId !== source.knowledgeSpaceId
          || String(row.versionNumber) !== source.version
          || !knowledgeVersionBodyHolds(row, source)
          || !releasedBody && !canReadKnowledgePageVersion(row, viewer)) throw new Error('An admitted document version was revoked')
        checkedKnowledge.add(key)
      })
    }
    onAuthorizedRole?.(spaceViewer.organizationRole)
  }

  return { authorize }
}

/** Re-resolve current UOA/team reach for each provider boundary; a saved source is no grant. */
export const authorizeContextSources = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  receipts: readonly ContextSourceReceipt[],
  onAuthorizedRole?: (role: string | null) => void,
): Promise<void> => {
  const session = await createContextAuthoritySession(deps, payload, context)
  await session.authorize(receipts, onAuthorizedRole)
}
