import { hashJsonValue } from '@deep/agent'
import { canReadKnowledgePageVersion, canReadSpace, createNativeKnowledgeProvider,
  preparePublishedBodyDisclosureRead, type PreparedBodyDisclosureRead,
  type KnowledgePageRecord, type KnowledgePageVersionRecord, type KnowledgeSpaceRecord } from '@nessie/knowledge'
import type { LiveEntitlements } from '@nessie/runtime'
import { EmailTriggerReplyError } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveKnowledgeAccessViewers } from './knowledge-access-viewers.js'
import { lockReviewedDocumentSources } from './knowledge-email-reply-source-locks.js'

/** A reviewed project is no permission to disclose private material stored inside one of its folders. */
export const emailReplyKnowledgeVersionAllowed = (
  context: Pick<BuiltinToolRuntimeContext, 'runContext'>,
  version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
  reviewedInstructionAgentIds: ReadonlySet<string> = new Set(),
): boolean => {
  const scope = context.runContext?.emailTriggerReply
  return !scope || Boolean(scope.scope.projectId && version.disclosureSources.length === 0
    && version.basisScopes.every(basis => basis.scopeType === 'project' && basis.scopeId === scope.scope.projectId
      || basis.scopeType === 'team' && basis.scopeId === scope.scope.launchOrigin.teamId
      || basis.scopeType === 'agent' && reviewedInstructionAgentIds.has(basis.scopeId)))
}

export const emailReplyKnowledgeSpaceAllowed = (
  context: Pick<BuiltinToolRuntimeContext, 'runContext'>, space: KnowledgeSpaceRecord,
): boolean => {
  const scope = context.runContext?.emailTriggerReply?.scope
  return !scope || Boolean(scope.projectId && space.projectId === scope.projectId
    && space.visibility === 'project' && space.ownerAgentId == null && space.userId == null
    && space.privateToAgentId == null && space.sensitivityTier !== 'restricted' && space.deletedAt == null)
}

export const emailReplyKnowledgePageAllowed = (
  context: Pick<BuiltinToolRuntimeContext, 'runContext'>, page: KnowledgePageRecord,
): boolean => {
  const scope = context.runContext?.emailTriggerReply
  if (!scope) return true
  // The selected published version is checked separately; a hidden newer draft is never read here.
  return page.projectId === scope.scope.projectId && page.visibility === 'project'
    && page.sensitivityTier !== 'restricted' && page.privateToAgentId == null && page.publishedVersion !== null
}

/** Team/shared-mail provenance may travel only through an actually read published document of the reviewed project. */
export const emailReplyReviewedDocumentSources = async (
  context: BuiltinToolRuntimeContext, currentEntitlements?: LiveEntitlements,
  preparedReleases: Map<string, PreparedBodyDisclosureRead> = new Map(),
): Promise<Set<string>> => {
  const scope = context.runContext?.emailTriggerReply
  if (!scope?.scope.projectId) return new Set()
  const receipts = context.consumedSources?.admittedVersions?.().filter(source => source.kind === 'knowledge_version') ?? []
  if (!receipts.length) return new Set()
  const ids = receipts.map(source => source.id)
  if (currentEntitlements) await lockReviewedDocumentSources(context, ids, scope.scope.projectId)
  const { disclosureViewer, viewer, reviewedInstructionAgentIds } =
    await resolveKnowledgeAccessViewers(context, currentEntitlements)
  const versions = await context.prisma.knowledgePageVersion.findMany({ where: { id: { in: ids }, page: {
    projectId: scope.scope.projectId, organizationId: scope.scope.launchOrigin.organizationId,
    visibility: 'project', privateToAgentId: null, deletedAt: null, sensitivityTier: { not: 'restricted' },
    space: { projectId: scope.scope.projectId, visibility: 'project', deletedAt: null, ownerAgentId: null,
      userId: null, privateToAgentId: null, sensitivityTier: { not: 'restricted' } },
  } }, select: { id: true, body: true, versionNumber: true, sourceContentHash: true,
    basisScopes: { select: { scopeType: true, scopeId: true } },
    disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } },
    page: { select: { publishedVersionId: true, spaceId: true } } } })
  const provider = createNativeKnowledgeProvider(context.prisma)
  const releasedIds = new Set<string>()
  for (const receipt of receipts) {
    const version = versions.find(candidate => candidate.id === receipt.id)
    const space = version
      ? await provider.getSpace(scope.scope.launchOrigin.organizationId, version.page.spaceId) : null
    let released = false
    if (receipt.disclosureGrantId && version) {
      if (!currentEntitlements) preparedReleases.set(receipt.id, await preparePublishedBodyDisclosureRead(
        context.prisma, { organizationId: scope.scope.launchOrigin.organizationId,
          versionId: receipt.id, viewer: disclosureViewer },
      ))
      const readRelease = preparedReleases.get(receipt.id)
      const release = readRelease ? await readRelease(context.prisma, Boolean(currentEntitlements)) : null
      released = release?.id === receipt.disclosureGrantId
      if (!released) throw new EmailTriggerReplyError()
      releasedIds.add(receipt.id)
    }
    if (!version || version.id !== version.page.publishedVersionId
      || receipt.version !== String(version.versionNumber)
      || receipt.hash !== (version.sourceContentHash ?? hashJsonValue(version.body))
      || !space || !emailReplyKnowledgeSpaceAllowed(context, space) || !canReadSpace(space, viewer)
      || !released && (!canReadKnowledgePageVersion(version, disclosureViewer)
        || !emailReplyKnowledgeVersionAllowed(context, version, reviewedInstructionAgentIds))) {
      throw new EmailTriggerReplyError()
    }
  }
  return new Set(versions.flatMap(version => releasedIds.has(version.id)
    ? [`project:${scope.scope.projectId}`]
    : version.basisScopes.map(basis => `${basis.scopeType}:${basis.scopeId}`)))
}
