import type { KnowledgePageRecord, KnowledgePageVersionRecord } from '@nessie/knowledge'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

/** A reviewed project is no permission to disclose private material stored inside one of its folders. */
export const emailReplyKnowledgeVersionAllowed = (
  context: BuiltinToolRuntimeContext,
  version: Pick<KnowledgePageVersionRecord, 'basisScopes' | 'disclosureSources'>,
): boolean => {
  const scope = context.runContext?.emailTriggerReply
  return !scope || Boolean(scope.scope.projectId && version.disclosureSources.length === 0
    && version.basisScopes.every(basis => basis.scopeType === 'project' && basis.scopeId === scope.scope.projectId
      || basis.scopeType === 'team' && basis.scopeId === scope.scope.launchOrigin.teamId))
}

export const emailReplyKnowledgePageAllowed = (
  context: BuiltinToolRuntimeContext, page: KnowledgePageRecord,
): boolean => {
  const scope = context.runContext?.emailTriggerReply
  if (!scope) return true
  // Search/list expose the current version, so an unpublished update cannot borrow the published version's authority.
  return page.projectId === scope.scope.projectId && page.visibility === 'project'
    && page.sensitivityTier !== 'restricted' && page.privateToAgentId == null && page.publishedVersion !== null
    && page.latestVersion?.id === page.publishedVersionId
    && emailReplyKnowledgeVersionAllowed(context, page.publishedVersion)
}

/** Team/shared-mail provenance may travel only through an actually read published document of the reviewed project. */
export const emailReplyReviewedDocumentSources = async (context: BuiltinToolRuntimeContext): Promise<Set<string>> => {
  const scope = context.runContext?.emailTriggerReply
  if (!scope?.scope.projectId) return new Set()
  const ids = context.consumedSources?.admittedVersions?.()
    .filter(source => source.kind === 'knowledge_version').map(source => source.id) ?? []
  const versions = await context.prisma.knowledgePageVersion.findMany({ where: { id: { in: ids }, page: {
    projectId: scope.scope.projectId, organizationId: scope.scope.launchOrigin.organizationId,
    visibility: 'project', privateToAgentId: null, deletedAt: null, sensitivityTier: { not: 'restricted' },
    space: { projectId: scope.scope.projectId, visibility: 'project', deletedAt: null, ownerAgentId: null },
  } }, select: { id: true, basisScopes: { select: { scopeType: true, scopeId: true } },
    disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } },
    page: { select: { publishedVersionId: true } } } })
  const admitted = versions.filter(version => version.id === version.page.publishedVersionId
    && emailReplyKnowledgeVersionAllowed(context, version))
  return new Set(admitted.flatMap(version => version.basisScopes.map(basis => `${basis.scopeType}:${basis.scopeId}`)))
}
