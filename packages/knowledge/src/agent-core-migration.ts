import { knowledgePageSourcePolicyAgentIdsInTransaction, lockAttachmentOwnershipInTransaction,
  lockKnowledgeSourcePolicyAgentIdsInTransaction, OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { admitVersionAttachmentInTransaction } from './version-attachment-ownership.js'
import { createHash, randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'
import { markdownProjectionForAttachment, indexVersionChunks, getMutablePage, type NativeKnowledgeProviderOptions } from './native-version-writer.js'
import { mergeVersionDisclosure, persistVersionDisclosure } from './version-disclosure.js'
import { CORE_DOCUMENT_ROLES, coreDocumentFilename } from './agent-core-contract.js'
import { isCollapsibleVersion, releaseCollapsedVersion, supersededAttachment } from './version-collapse.js'
import { knowledgeChangeAuthor, recordKnowledgeChanges, type KnowledgeChangeInput } from './change-journal.js'
import type {
  AgentCoreDocumentUpdateInput,
  AgentCoreDocumentUpdateResult,
  AgentCoreMigrationInput,
  AgentCoreMigrationResult,
} from './types.js'

const REQUIRED_ROLES = CORE_DOCUMENT_ROLES

const sourceHash = (identity: string, workingRules: string): string =>
  createHash('sha256').update(JSON.stringify([identity, workingRules])).digest('hex')

const contentHash = (value: string): string => createHash('sha256').update(value).digest('hex')

const assertCompleteRoles = (roles: readonly string[]): void => {
  if (roles.length !== REQUIRED_ROLES.length || new Set(roles).size !== REQUIRED_ROLES.length
    || !REQUIRED_ROLES.every((role) => roles.includes(role))) {
    throw new KnowledgeConflictError('Core instructions must contain one AGENTS.md and one personality.md document')
  }
}

/** The normal document download path authorizes through this owning page. */
const bindCoreAttachment = async (
  tx: Prisma.TransactionClient,
  attachmentId: string,
  pageId: string,
  organizationId: string,
): Promise<void> => {
  await admitVersionAttachmentInTransaction(tx, organizationId, attachmentId)
  const bound = await tx.attachment.updateMany({
    data: { knowledgePageId: pageId },
    where: { id: attachmentId, organizationId, OR: [{ knowledgePageId: null }, { knowledgePageId: pageId }] },
  })
  if (bound.count !== 1) throw new KnowledgeConflictError('Core attachment belongs to another document')
}

const lockCoreSourcePolicies = async (
  tx: Prisma.TransactionClient, organizationId: string, pageIds: string[], agentIds: string[],
): Promise<string[]> => {
  const owners = await Promise.all(pageIds.map((pageId) =>
    knowledgePageSourcePolicyAgentIdsInTransaction(tx, organizationId, pageId)))
  const ids = [...new Set([...agentIds, ...owners.flat()])].sort()
  await lockKnowledgeSourcePolicyAgentIdsInTransaction(tx, ids)
  return ids
}

/**
 * Atomically makes staged Markdown attachments the only active core authority.
 * FileService owns the bytes before this transaction begins; a caller removes
 * those staged attachments if this transaction does not commit.
 */
export const migrateAgentCoreDocuments = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: AgentCoreMigrationInput,
): Promise<AgentCoreMigrationResult> => {
  const projections = await Promise.all(input.drafts.map(async (draft) => {
    const projection = await markdownProjectionForAttachment(
      prisma, options, input.organizationId, draft.attachmentId,
    )
    if (!projection) throw new KnowledgeConflictError('Core instructions must be Markdown files')
    return { ...draft, projection }
  }))

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtext(${input.agentId}), hashtext('agent_core_migration'))
    `)
    const [agent, documentProject] = await Promise.all([
      tx.agent.findFirst({
        where: { id: input.agentId, organizationId: input.organizationId, systemManaged: false },
        select: { id: true, speakingStyle: true, systemPrompt: true },
      }),
      tx.project.findFirst({
        where: { id: input.projectId, organizationId: input.organizationId },
        select: { id: true },
      }),
    ])
    if (!agent || !documentProject) {
      throw new KnowledgeConflictError('Agent document project is outside its organization')
    }
    const marker = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
          scopeId: 'agent',
          operationKey: input.agentId,
        },
      },
      select: { id: true },
    })
    if (marker) {
      if (agent.systemPrompt === null && agent.speakingStyle === null) return { kind: 'already_migrated' }
      throw new KnowledgeConflictError('Agent core migration marker conflicts with legacy instructions')
    }
    const mappings = await tx.agentCoreDocument.findMany({
      where: { agentId: input.agentId }, select: { role: true }, orderBy: { role: 'asc' },
    })
    if (mappings.length > 0) {
      assertCompleteRoles(mappings.map((mapping) => mapping.role))
      if (agent.systemPrompt !== null || agent.speakingStyle !== null) {
        throw new KnowledgeConflictError('Agent core migration is incomplete and needs repair')
      }
      await tx.operationReceipt.create({
        data: {
          scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
          scopeId: 'agent',
          operationKey: input.agentId,
          id: randomUUID(),
          organizationId: input.organizationId,
          inputHash: sourceHash('', ''),
          payload: { documentCount: REQUIRED_ROLES.length, migratedAt: new Date().toISOString() },
        },
      })
      return { kind: 'already_migrated' }
    }
    const identity = agent.systemPrompt ?? ''
    const workingRules = agent.speakingStyle ?? ''
    assertCompleteRoles(projections.map((draft) => draft.role))
    const expectedHash = new Map([
      ['identity', contentHash(identity)],
      ['working_rules', contentHash(workingRules)],
    ])
    if (projections.some((draft) => draft.projection.sourceContentHash !== expectedHash.get(draft.role))) {
      return { kind: 'stale' }
    }
    const space = await tx.knowledgeSpace.findFirst({
      where: {
        id: input.spaceId,
        organizationId: input.organizationId,
        ownerAgentId: input.agentId,
        projectId: input.projectId,
        deletedAt: null,
      },
      select: { id: true, teamId: true, visibility: true, sensitivityTier: true, privateToAgentId: true },
    })
    if (!space) throw new KnowledgeConflictError('Agent document home is unavailable')
    await lockCoreSourcePolicies(tx, input.organizationId, [],
      [input.agentId, ...(space.privateToAgentId ? [space.privateToAgentId] : [])])
    await lockAttachmentOwnershipInTransaction(
      tx, input.organizationId, input.drafts.map((draft) => draft.attachmentId),
    )
    const pageIds: string[] = []
    const changes: KnowledgeChangeInput[] = []
    for (const draft of projections) {
      const page = await tx.knowledgePage.create({
        data: {
          createdBy: input.authorId,
          documentRole: draft.role,
          kind: 'file',
          organizationId: input.organizationId,
          position: await tx.knowledgePage.count({
            where: { parentPageId: null, spaceId: input.spaceId },
          }),
          projectId: input.projectId,
          sensitivityTier: space.sensitivityTier,
          spaceId: input.spaceId,
          teamId: space.teamId,
          title: coreDocumentFilename(draft.role),
          visibility: space.visibility,
        },
      })
      await bindCoreAttachment(tx, draft.attachmentId, page.id, input.organizationId)
      const version = await tx.knowledgePageVersion.create({
        data: {
          attachmentId: draft.attachmentId,
          authorId: input.authorId,
          authorType: input.authorType,
          body: draft.projection.body,
          origin: input.origin ?? 'legacy_migration',
          pageId: page.id,
          sourceContentHash: draft.projection.sourceContentHash,
          trust: input.trust ?? 'unverified_import',
          versionNumber: 1,
        },
      })
      await persistVersionDisclosure(tx, {
        disclosure: draft,
        organizationId: input.organizationId,
        versionId: version.id,
      })
      await tx.knowledgePage.update({
        where: { id: page.id }, data: { publishedVersionId: version.id, status: 'published' },
      })
      await tx.agentCoreDocument.create({
        data: {
          agentId: input.agentId,
          legacySourceHash: expectedHash.get(draft.role),
          migratedAt: new Date(),
          pageId: page.id,
          role: draft.role,
        },
      })
      await indexVersionChunks(tx, options, page, version)
      if (options.onPagePublished) {
        await options.onPagePublished(tx, {
          actorUserId: input.authorType === 'user' ? input.authorId : null,
          organizationId: input.organizationId,
          pageId: page.id,
          projectId: input.projectId,
          spaceId: input.spaceId,
          versionId: version.id,
        })
      }
      pageIds.push(page.id)
      changes.push(createdCoreChange(input, page, version.id))
    }
    const cutover = await tx.agent.updateMany({
      where: {
        id: input.agentId,
        organizationId: input.organizationId,
        speakingStyle: agent.speakingStyle,
        systemPrompt: agent.systemPrompt,
      },
      data: { speakingStyle: null, systemPrompt: null },
    })
    if (cutover.count !== 1) throw new KnowledgeConflictError('Agent instructions changed during migration')
    await tx.operationReceipt.create({
      data: {
        scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
        scopeId: 'agent',
        operationKey: input.agentId,
        id: randomUUID(),
        organizationId: input.organizationId,
        inputHash: sourceHash(identity, workingRules),
        payload: { documentCount: pageIds.length, migratedAt: new Date().toISOString() },
      },
    })
    await recordKnowledgeChanges(tx, changes)
    return { kind: 'migrated', pageIds }
  })
}

/** The journal row for a core document page this module created. */
const createdCoreChange = (
  input: { organizationId: string; authorType: string; authorId: string },
  page: { id: string; spaceId: string; revision: number; parentPageId: string | null; title: string },
  versionId: string,
): KnowledgeChangeInput => ({
  organizationId: input.organizationId, spaceId: page.spaceId, kind: 'page_created', pageId: page.id,
  versionId, revision: page.revision, parentPageId: page.parentPageId, title: page.title,
  actor: knowledgeChangeAuthor(input.authorType, input.authorId),
})

/**
 * The only writer for active core documents after cutover.  The attachment
 * bytes have already passed through FileService; this transaction pins them to
 * a new immutable version and advances the published pointer under a version
 * CAS.  It deliberately never touches Agent.systemPrompt/speakingStyle.
 */
class CoreDocumentStaleRollback extends Error {}

export const updateAgentCoreDocuments = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: AgentCoreDocumentUpdateInput,
): Promise<AgentCoreDocumentUpdateResult> => {
  const projections = await Promise.all(input.drafts.map(async (draft) => {
    const projection = await markdownProjectionForAttachment(
      prisma, options, input.organizationId, draft.attachmentId,
    )
    if (!projection) throw new KnowledgeConflictError('Core instructions must be Markdown files')
    return { ...draft, projection }
  }))

  return prisma.$transaction<AgentCoreDocumentUpdateResult>(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtext(${input.agentId}), hashtext('agent_core_migration'))
    `)
    const [agent, documentProject] = await Promise.all([
      tx.agent.findFirst({
        where: { id: input.agentId, organizationId: input.organizationId, systemManaged: false },
        select: { id: true, speakingStyle: true, systemPrompt: true },
      }),
      tx.project.findFirst({
        where: { id: input.projectId, organizationId: input.organizationId },
        select: { id: true },
      }),
    ])
    if (!agent || !documentProject) {
      throw new KnowledgeConflictError('Agent document project is outside its organization')
    }
    if (agent.systemPrompt !== null || agent.speakingStyle !== null) {
      throw new KnowledgeConflictError('Agent core migration is not complete')
    }
    const markerRow = await tx.operationReceipt.findUnique({
      where: {
        scopeKind_scopeId_operationKey: {
          scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
          scopeId: 'agent',
          operationKey: input.agentId,
        },
      },
      select: { payload: true },
    })
    const markerPayload = (markerRow?.payload && typeof markerRow.payload === 'object' && !Array.isArray(markerRow.payload))
      ? markerRow.payload as { documentCount?: number; migratedAt?: string }
      : null
    const marker = markerRow ? { documentCount: typeof markerPayload?.documentCount === 'number' ? markerPayload.documentCount : 0 } : null
    if (!marker) throw new KnowledgeConflictError('Agent core migration is not complete')
    const mappingsQuery = {
      where: { agentId: input.agentId },
      include: {
        page: {
          include: {
            publishedVersion: { include: { basisScopes: true, disclosureSources: true } },
            versions: { orderBy: { versionNumber: 'desc' }, take: 1, select: { id: true } },
          },
        },
      },
    } satisfies Prisma.AgentCoreDocumentFindManyArgs
    let mappings = await tx.agentCoreDocument.findMany(mappingsQuery)
    const home = await tx.knowledgeSpace.findFirst({
      where: { id: input.spaceId, organizationId: input.organizationId }, select: { privateToAgentId: true },
    })
    const policyIds = await lockCoreSourcePolicies(tx, input.organizationId, mappings.map((mapping) => mapping.pageId),
      [input.agentId, ...(home?.privateToAgentId ? [home.privateToAgentId] : [])])
    // Native core edits lock the page before its attachment. Take every mapped
    // page in UUID order, then reload the CAS basis after acquiring those locks.
    for (const pageId of mappings.map((mapping) => mapping.pageId).sort()) {
      await getMutablePage(tx, input.organizationId, pageId, policyIds)
    }
    mappings = await tx.agentCoreDocument.findMany(mappingsQuery)
    await lockAttachmentOwnershipInTransaction(
      tx, input.organizationId, input.drafts.map((draft) => draft.attachmentId),
    )
    const mappedByRole = new Map(mappings.map((mapping) => [mapping.role, mapping]))
    if (mappings.length === 0) {
      if (marker.documentCount !== 0) throw new KnowledgeConflictError('Agent core instructions are incomplete')
      assertCompleteRoles(projections.map((draft) => draft.role))
      const space = await tx.knowledgeSpace.findFirst({
        where: {
          id: input.spaceId,
          organizationId: input.organizationId,
          ownerAgentId: input.agentId,
          projectId: input.projectId,
          deletedAt: null,
        },
        select: { id: true, teamId: true, visibility: true, sensitivityTier: true, privateToAgentId: true },
      })
      if (!space) throw new KnowledgeConflictError('Agent document home is unavailable')
      const pageIds: string[] = []
      const changes: KnowledgeChangeInput[] = []
      for (const draft of projections) {
        const page = await tx.knowledgePage.create({
          data: {
            createdBy: input.authorId, documentRole: draft.role, kind: 'file',
            organizationId: input.organizationId,
            position: await tx.knowledgePage.count({
              where: { parentPageId: null, spaceId: input.spaceId },
            }),
            projectId: input.projectId,
            sensitivityTier: space.sensitivityTier,
            spaceId: input.spaceId,
            teamId: space.teamId,
            title: coreDocumentFilename(draft.role),
            visibility: space.visibility,
          },
        })
        await bindCoreAttachment(tx, draft.attachmentId, page.id, input.organizationId)
        const version = await tx.knowledgePageVersion.create({ data: {
          attachmentId: draft.attachmentId,
          authorId: input.authorId,
          authorType: input.authorType,
          body: draft.projection.body,
          origin: input.origin ?? (input.authorType === 'agent' ? 'agent_authored' : 'user_authored'),
          pageId: page.id,
          sourceContentHash: draft.projection.sourceContentHash,
          trust: input.trust ?? (input.authorType === 'agent' ? 'inferred' : 'explicitly_confirmed'),
          versionNumber: 1,
        } })
        await persistVersionDisclosure(tx, {
          disclosure: draft, organizationId: input.organizationId, versionId: version.id,
        })
        await tx.knowledgePage.update({
          where: { id: page.id }, data: { publishedVersionId: version.id, status: 'published' },
        })
        await tx.agentCoreDocument.create({
          data: {
            agentId: input.agentId,
            legacySourceHash: null,
            migratedAt: new Date(),
            pageId: page.id,
            role: draft.role,
          },
        })
        await indexVersionChunks(tx, options, page, version)
        if (options.onPagePublished) {
          await options.onPagePublished(tx, {
            actorUserId: input.authorType === 'user' ? input.authorId : null,
            organizationId: input.organizationId, pageId: page.id,
            projectId: input.projectId, spaceId: input.spaceId, versionId: version.id,
          })
        }
        pageIds.push(page.id)
        changes.push(createdCoreChange(input, page, version.id))
      }
      await tx.operationReceipt.update({
        where: {
          scopeKind_scopeId_operationKey: {
            scopeKind: OPERATION_RECEIPT_SCOPE.AGENT_CORE_DOCUMENT_MIGRATION,
            scopeId: 'agent',
            operationKey: input.agentId,
          },
        },
        data: {
          payload: {
            ...(markerPayload ?? {}),
            documentCount: pageIds.length,
          },
        },
      })
      await recordKnowledgeChanges(tx, changes)
      return { kind: 'updated', pageIds }
    }
    assertCompleteRoles(mappings.map((mapping) => mapping.role))
    if (marker.documentCount !== mappings.length) {
      throw new KnowledgeConflictError('Agent core instructions are incomplete')
    }
    if (new Set(projections.map((draft) => draft.role)).size !== projections.length) {
      throw new KnowledgeConflictError('A core instruction role may be updated only once per operation')
    }
    // Validate every compare-and-swap before appending anything. Returning
    // `stale` after the first role advanced would otherwise commit half of a
    // two-file update and let the caller delete an attachment that the first
    // new published version now referenced.
    const prepared = projections.map((draft) => {
      const mapping = mappedByRole.get(draft.role)
      const previous = mapping?.page.publishedVersion
      if (!mapping || mapping.page.deletedAt || !previous || !draft.expectedPublishedVersionId
        || previous.id !== draft.expectedPublishedVersionId
        || mapping.page.versions[0]?.id !== previous.id) return null
      return { draft, mapping, previous }
    })
    if (prepared.some((entry) => entry === null)) return { kind: 'stale' }
    const pageIds: string[] = []
    const releasedAttachmentIds: string[] = []
    const changes: KnowledgeChangeInput[] = []
    for (const entry of prepared) {
      if (!entry) continue
      const { draft, mapping, previous } = entry
      // Claim the published pointer before anything moves under it.
      const claimed = await tx.knowledgePage.updateMany({
        where: { id: mapping.pageId, publishedVersionId: previous.id },
        data: { revision: { increment: 1 } },
      })
      if (claimed.count !== 1) throw new CoreDocumentStaleRollback()
      // Inside the quiet window a person's edits replace the published version
      // they wrote last; a run that pinned it keeps it, so it is never replaced.
      const collapses = input.versionIntent !== undefined && await isCollapsibleVersion(tx, {
        author: { id: input.authorId, type: input.authorType },
        latest: previous,
        page: mapping.page,
        republishes: true,
      })
      if (collapses) await releaseCollapsedVersion(tx, previous)
      await bindCoreAttachment(tx, draft.attachmentId, mapping.pageId, input.organizationId)
      const version = await tx.knowledgePageVersion.create({ data: {
        attachmentId: draft.attachmentId,
        authorId: input.authorId,
        authorType: input.authorType,
        body: draft.projection.body,
        origin: input.origin ?? (input.authorType === 'agent' ? 'agent_authored' : 'user_authored'),
        pageId: mapping.pageId,
        sourceContentHash: draft.projection.sourceContentHash,
        trust: input.trust ?? (input.authorType === 'agent' ? 'inferred' : 'explicitly_confirmed'),
        versionNumber: collapses ? previous.versionNumber : previous.versionNumber + 1,
      } })
      await persistVersionDisclosure(tx, {
        disclosure: mergeVersionDisclosure(previous, undefined),
        organizationId: input.organizationId,
        versionId: version.id,
      })
      await tx.knowledgePage.update({
        where: { id: mapping.pageId },
        data: {
          openVersionId: input.versionIntent === 'autosave' ? version.id : null,
          publishedVersionId: version.id,
          status: 'published',
        },
      })
      await indexVersionChunks(tx, options, mapping.page, version)
      if (collapses) {
        const released = await supersededAttachment(tx, previous.attachmentId)
        if (released) releasedAttachmentIds.push(released)
      }
      // A replacement continues the publication already announced for this sitting.
      if (!collapses && options.onPagePublished) {
        await options.onPagePublished(tx, {
          actorUserId: input.authorType === 'user' ? input.authorId : null,
          organizationId: input.organizationId,
          pageId: mapping.pageId,
          projectId: input.projectId,
          spaceId: input.spaceId,
          versionId: version.id,
        })
      }
      pageIds.push(mapping.pageId)
      changes.push({
        organizationId: input.organizationId, spaceId: mapping.page.spaceId, kind: 'version_created',
        pageId: mapping.pageId, versionId: version.id, revision: mapping.page.revision + 1,
        parentPageId: mapping.page.parentPageId, title: mapping.page.title,
        actor: knowledgeChangeAuthor(input.authorType, input.authorId),
      })
    }
    await recordKnowledgeChanges(tx, changes)
    return { kind: 'updated', pageIds, releasedAttachmentIds }
  }).catch((error: unknown) => {
    if (error instanceof CoreDocumentStaleRollback) return { kind: 'stale' } as const
    throw error
  })
}
