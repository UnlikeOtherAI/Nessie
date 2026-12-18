import { invalidateKnowledgePublication } from './publication-review.js'
import { currentVersionOrder } from './version-order.js'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { EMPTY_DIGEST } from './markdown-projection.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  agentInTeamWhere, conversableSiteAgentFilter, selectedTeamIdOf, writeAuditEntryInTransaction,
  teamViewerOf,
} from '@nessie/db'
import { assertAgentFieldAuthority, AgentEditAuthorityError, attributionFromActorContext,
  resolveAgentActorEntitlements, resolveDisclosureViewer, type AgentEditActor, type FileService } from '@nessie/runtime'
import type { AuthorizedActionContext, ReconcileAgentCoreDocumentBody } from '@nessie/schemas'
import { canReadSpace, loadSpaceViewer } from './access.js'
import { AgentCoreConflictError } from './agent-core-drafts.js'
import { CoreDocumentIntegrityError, coreDocumentFilename, readActiveAgentCoreSources } from './agent-core-documents.js'
import { bindCoreAttachment, lockCoreSourcePolicies } from './agent-core-migration.js'
import { recordKnowledgeChange } from './change-journal.js'
import { KnowledgeConflictError } from './errors.js'
import { mapSpace, spaceInclude } from './native-mappers.js'
import { getMutablePage, markdownProjectionForAttachment, indexVersionChunks,
  type NativeKnowledgeProviderOptions } from './native-version-writer.js'
import { nativePageIdsWithUnreadableVersions } from './native-version-disclosure.js'
import { canReadKnowledgePageVersion } from './version-disclosure-access.js'
import { announceVersionCreated } from './version-events.js'
import { mergeVersionDisclosure, persistVersionDisclosure } from './version-disclosure.js'

type Request = ReconcileAgentCoreDocumentBody & {
  organizationId: string
  agentId: string
  pairedDecisionNote?: string
  admitPairedDecision?: (tx: Prisma.TransactionClient, projectId: string) => Promise<AuthorizedActionContext>
  assertPublicationAllowed: (
    tx: Prisma.TransactionClient, projectId: string, actor: AuthorizedActionContext,
  ) => Promise<void>
  actor: AgentEditActor & { sourceActor: AuthorizedActionContext }
}

const draftReceipt = (input: Request) => ({
  ...(input.action === 'keep_published'
    ? { expectedLatestVersionHash: createHash('sha256').update(input.expectedLatestVersionId).digest('hex') } : {}),
  ...(input.expectedDraftRevision !== undefined ? { expectedDraftRevision: input.expectedDraftRevision } : {}),
})

const stale = () => new AgentCoreConflictError('AGENT_CORE_STALE')
const denied = () => new AgentEditAuthorityError('AGENT_EDIT_NOT_ENTITLED',
  'A person who can edit the agent and read the file’s full history must choose a version.')

// Check before copying any bytes, then repeat against the locked pair. A receipt
// distinguishes a retry from a different decision that happens to have the same text.
const inspect = async (db: Prisma.TransactionClient, input: Request) => {
  const { agentId, organizationId, actor, pageId, role, action,
    expectedPublishedVersionId, expectedLatestVersionId } = input
  const agent = await db.agent.findFirst({ where: { id: agentId, organizationId, deletedAt: null,
    ...(input.admitPairedDecision ? agentInTeamWhere(selectedTeamIdOf(actor.sourceActor.tenant),
      teamViewerOf(actor.sourceActor)) : {}),
    systemManaged: false, siteAgentInstallation: conversableSiteAgentFilter() } })
  if (!agent) throw stale()
  await assertAgentFieldAuthority(db, actor, agent, {})
  const sources = await readActiveAgentCoreSources(db, input).catch((error: unknown) => {
    if (error instanceof CoreDocumentIntegrityError) throw stale()
    throw error
  })
  const source = sources.find(candidate => candidate.document.role === role)
  if (!source || source.document.pageId !== pageId) throw stale()
  const space = await db.knowledgeSpace.findUnique({ where: { id: source.document.spaceId }, include: spaceInclude })
  const liveEntitlements = await resolveAgentActorEntitlements(db, actor)
  const teamId = actor.sourceActor.tenant.teamId ?? null
  const viewer = await loadSpaceViewer(db, organizationId, { actorType: 'user', actorId: actor.userId },
    { teamId, liveEntitlements })
  const disclosure = await resolveDisclosureViewer(db, organizationId, actor.userId,
    { teamId, liveEntitlements, sourceActor: actor.sourceActor })
  if (!space || !canReadSpace(mapSpace(space), viewer) || disclosure.kind !== 'user'
    || !canReadKnowledgePageVersion(source.document, disclosure)) throw denied()
  const latest = await db.knowledgePageVersion.findFirst({ where: { pageId },
    orderBy: currentVersionOrder, include: { basisScopes: true, disclosureSources: true } })
  if (!latest) throw stale()
  if (!canReadKnowledgePageVersion(latest, disclosure)
    || (await nativePageIdsWithUnreadableVersions(db, organizationId, [pageId], disclosure)).has(pageId)) throw denied()
  const published = source.document.versionId
  if (published === latest.id) {
    const receipt = await db.auditLog.findFirst({ where: {
      organizationId, resourceType: 'knowledge_page', resourceId: pageId, action: 'kb.page.updated',
      outcome: 'success', AND: Object.entries({ agentId, role, reconcile: action,
        expectedPublishedVersionId, ...draftReceipt(input), publishedVersionId: published })
        .map(([key, value]) => ({ metadata: { path: [key], equals: value } })),
    }, select: { id: true } })
    if (receipt && (action === 'keep_published' || expectedLatestVersionId === published)) return null
    throw stale()
  }
  if (published !== expectedPublishedVersionId || latest.id !== expectedLatestVersionId
    || (latest.draftRevision ?? 0) !== (input.expectedDraftRevision ?? 0)) throw stale()
  return { source, latest }
}

export const reconcileAgentCoreDocument = async (
  prisma: PrismaClient, files: FileService, options: NativeKnowledgeProviderOptions, input: Request,
): Promise<boolean> => {
  const { agentId, organizationId, actor, pageId, role, action, expectedPublishedVersionId } = input
  const context = actor.sourceActor
  if (Boolean(context.actionContext.agentCredentialId) !== Boolean(input.admitPairedDecision)
    || context.actionContext.machinePurpose
    || context.actor.actorType !== 'user' || context.actor.actorId !== actor.userId
    || context.tenant.organizationId !== organizationId) throw denied()
  const initial = await inspect(prisma, input)
  if (!initial) return false
  const attribution = attributionFromActorContext(context)
  const scope = {
    projectId: initial.source.projectId, spaceId: initial.source.document.spaceId, teamId: initial.source.teamId,
  }
  let copy: string | undefined
  let committed = false
  try {
    if (action === 'keep_published') {
      const { source } = initial
      const body = source.sourceContentHash === EMPTY_DIGEST ? Readable.from([Buffer.alloc(0)])
        : (await files.openStream(source.attachmentId, organizationId))?.stream
      if (!body) throw new KnowledgeConflictError('The published Markdown file is unavailable.')
      try {
        const stored = await files.store({ attribution, organizationId, uploaderId: actor.userId,
          body, filename: coreDocumentFilename(role), mime: 'text/markdown; charset=utf-8', scope })
        copy = stored.attachment.id
      } finally {
        body.destroy()
      }
    }
    const attachmentId = copy ?? initial.latest.attachmentId
    if (!attachmentId) throw new KnowledgeConflictError('Only a Markdown file can be published.')
    let projection: Awaited<ReturnType<typeof markdownProjectionForAttachment>>
    try {
      projection = await markdownProjectionForAttachment(prisma, options, organizationId, attachmentId)
    } catch (error) {
      if (!await inspect(prisma, input)) return false
      throw error
    }
    if (!projection || projection.sourceContentHash !== (copy ? initial.source : initial.latest).sourceContentHash) {
      throw new KnowledgeConflictError('The selected version needs an intact Markdown file.')
    }

    committed = await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${agentId}), hashtext('agent_core_migration'))`
      const mappings = await tx.agentCoreDocument.findMany({ where: { agentId }, select: { pageId: true } })
      const ids = mappings.map(mapping => mapping.pageId).sort()
      const policies = await lockCoreSourcePolicies(tx, organizationId, ids, [agentId])
      let page
      for (const id of ids) {
        const current = await getMutablePage(tx, organizationId, id, policies)
        if (id === pageId) page = current
      }
      if (!page) throw stale()
      const current = await input.admitPairedDecision?.(tx, page.projectId) ?? context
      const locked = await inspect(tx, { ...input, actor: { ...actor, sourceActor: current } })
      if (!locked) return false
      if (copy && (page.teamId !== scope.teamId || page.projectId !== scope.projectId
        || page.spaceId !== scope.spaceId)) throw stale()
      const { source, latest } = locked
      if (!copy && latest.attachmentId !== attachmentId) throw stale()
      // Binding locks the attachment row and rejects competing owners.
      await bindCoreAttachment(tx, attachmentId, pageId, organizationId)
      if (action === 'publish_draft') await input.assertPublicationAllowed(tx, page.projectId, current)
      const version = copy ? await tx.knowledgePageVersion.create({ data: {
        pageId, attachmentId: copy, versionNumber: latest.versionNumber + 1, ...projection,
        authorType: 'user', authorId: actor.userId, origin: 'user_authored', trust: 'explicitly_confirmed',
      } }) : latest
      // File drafts already inherit the previous version. Only backfill missing
      // lineage on legacy drafts. A rejected draft never contributed to the copy.
      const disclosure = mergeVersionDisclosure(source.document, copy ? undefined : latest)
      if (copy || disclosure.basisScopes.length > latest.basisScopes.length
        || disclosure.disclosureSources.length > latest.disclosureSources.length) {
        await persistVersionDisclosure(tx, { organizationId, versionId: version.id, disclosure })
      }
      await tx.knowledgePage.update({ where: { id: pageId }, data: {
        publishedVersionId: version.id, openVersionId: null, status: 'published', revision: { increment: 1 },
      } })
      await invalidateKnowledgePublication(tx, page)
      await indexVersionChunks(tx, options, page, version)
      if (copy) await announceVersionCreated(tx, options, page, version)
      await options.onPagePublished?.(tx, { actorUserId: actor.userId, organizationId, pageId,
        projectId: page.projectId, spaceId: page.spaceId, versionId: version.id })
      const { requestId } = context.actionContext
      await writeAuditEntryInTransaction(tx, {
        organizationId, projectId: page.projectId, teamId: page.teamId, actorType: 'user', actorId: actor.userId,
        resourceType: 'knowledge_page', resourceId: pageId, action: 'kb.page.updated', outcome: 'success', requestId,
        metadata: { agentId, role, reconcile: action, expectedPublishedVersionId, ...draftReceipt(input),
          publishedVersionId: version.id, ...(current.actionContext.agentCredentialId ? {
            actorUserId: actor.userId, agentCredentialId: current.actionContext.agentCredentialId,
            via: 'mcp_agent_credential', publishedVersionHash: projection.sourceContentHash,
            reviewedDraftHash: latest.sourceContentHash,
            ...(input.pairedDecisionNote === undefined ? {} : { note: input.pairedDecisionNote }),
          } : {}) },
      })
      await recordKnowledgeChange(tx, { organizationId, spaceId: page.spaceId,
        kind: copy ? 'version_created' : 'page_published', pageId, versionId: version.id, revision: page.revision + 1,
        parentPageId: page.parentPageId, title: page.title, actor: { type: 'user', id: actor.userId } })
      return true
    })
    return committed
  } finally {
    if (copy && !committed) await files.delete(copy, organizationId, attribution,
      scope, { onlyUnreferenced: true }).catch(() => undefined)
  }
}
