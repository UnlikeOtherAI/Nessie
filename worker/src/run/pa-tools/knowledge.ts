import {
  canReadSpace,
  htmlToPlainText,
  canReadKnowledgePageVersion,
  createNativeKnowledgeProvider,
  mapPage,
  pageInclude,
  searchDocumentsOnce,
  readableKnowledgePage,
  readablePageTree,
  knowledgeVersionCaption,
  sliceDocumentRevision,
  type KnowledgePageRecord,
  type KnowledgePageTreeNode,
  type KnowledgeSpaceRecord,
  type SpaceViewer,
} from '@nessie/knowledge'
import { attributionFromActorContext, type DisclosureViewer } from '@nessie/runtime'
import { DIRECT_DOCUMENT_READ_MAX_BYTES, EMBEDDING_DIMENSIONS, type DocumentReadInput } from '@nessie/schemas'
import { readPreparedDocument, requestsDocumentSections } from './document-sections.js'
import { postReferenceList } from './reference-list.js'
import { buildWorkerKnowledgeOrigin } from './knowledge-provider.js'
import { formatNessieResourceLink } from '../nessie-resource-link.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  ACCESS_DENIED_MESSAGE,
  loadReadableVersion,
  openReadablePage,
  resolveKnowledgeAccessViewers,
  versionPlainText,
  type PageReadDependencies,
} from './knowledge-page-gate.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from './knowledge-basis.js'
import { truncate } from './tool-output.js'
import { emailReplyKnowledgePageAllowed, emailReplyKnowledgeSpaceAllowed, emailReplyKnowledgeVersionAllowed } from './knowledge-email-reply-scope.js'
import { publishedOnlyKnowledgeRead } from './knowledge-read-selection.js'
import { announcePageRead } from './collaboration-presence.js'
import {
  NO_FOLDERS_ON_THIS_CHANNEL,
  websiteChatAnswerSpaceIds,
  websiteChatHasNoFolders,
  websiteChatSpaceAllowed,
  websiteChatSpaceRefusal,
} from './knowledge-website-chat-scope.js'

export { resolveKnowledgeAccessViewers, type KnowledgeAccessViewers } from './knowledge-page-gate.js'

const MAX_KB_SEARCH_LIMIT = 8
const DEFAULT_KB_SEARCH_LIMIT = 5
const MAX_LIST_SPACES = 50

// A published-only projection deliberately hides mutable draft titles. An empty
// published body still has a readable page, but no caption to use as its link.
const knowledgePageCaption = (page: Pick<KnowledgePageRecord, 'title' | 'publishedReadOnly'>): string =>
  page.publishedReadOnly && !page.title.trim() ? 'Untitled published page' : page.title

export const resolveKnowledgeDisclosureViewer = async (
  context: BuiltinToolRuntimeContext,
): Promise<DisclosureViewer> => (await resolveKnowledgeAccessViewers(context)).disclosureViewer

export const canReadPageVersions = async (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
  disclosureViewer?: Awaited<ReturnType<typeof resolveKnowledgeDisclosureViewer>>,
): Promise<boolean> => {
  if (!emailReplyKnowledgePageAllowed(context, page)) return false
  const viewer = disclosureViewer ?? await resolveKnowledgeDisclosureViewer(context)
  const versions = await context.prisma.knowledgePageVersion.findMany({
    where: { pageId: page.id },
    select: {
      basisScopes: { select: { scopeId: true, scopeType: true } },
      disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
    },
  })
  if (versions.length === 0) return true
  return versions.every((version) => canReadKnowledgePageVersion(version, viewer))
}

export const recordPageVersionRead = async (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
): Promise<void> => {
  const versions = page.publishedReadOnly ? [page.publishedVersion]
    : await createNativeKnowledgeProvider(context.prisma).listVersions(page.organizationId, page.id)
  for (const version of versions) {
    if (version) recordKnowledgeVersionRead(context, version, page.spaceId)
  }
}

export const clampKbSearchLimit = (value: unknown): number => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return DEFAULT_KB_SEARCH_LIMIT
  return Math.min(Math.max(Math.trunc(parsed), 1), MAX_KB_SEARCH_LIMIT)
}

// Lexical search remains available when the provider cannot supply a usable embedding.
const resolveQueryEmbedding = async (
  context: BuiltinToolRuntimeContext,
  query: string,
): Promise<number[] | null> => {
  if (!context.modelClient) return null
  try {
    const embedding = await context.modelClient.embed(query, {
      usage: attributionFromActorContext(context.actorContext, {
        agentId: context.agentId,
        agentKind: context.agentKind,
        runId: context.run.id,
      }),
    })
    if (!Array.isArray(embedding) || embedding.length !== EMBEDDING_DIMENSIONS) return null
    // pgvector stores float32 values. An unusable query must leave lexical search available.
    for (const value of embedding) {
      if (!Number.isFinite(value)) return null
      const float = Math.fround(value)
      if (!Number.isFinite(float) || (float === 0 && value !== 0)) return null
    }
    return embedding.some(value => value !== 0) ? embedding : null
  } catch (error) {
    console.warn('kb_search: query embedding failed, degrading to lexical-only', error)
    return null
  }
}

export const runKbSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: { query: string; spaceId?: string; projectId?: string; taskId?: string;
    limit?: unknown; publishedOnly?: boolean; present?: boolean },
): Promise<ToolExecutionResult> => {
  const query = input.query.trim()
  if (!query) {
    throw new Error('query is required.')
  }

  // A website visitor's wake searches only its channel's folders, inside the query.
  const fence = websiteChatAnswerSpaceIds(context)
  const outsideFolders = websiteChatHasNoFolders(context) ? NO_FOLDERS_ON_THIS_CHANNEL
    : input.spaceId ? websiteChatSpaceRefusal(context, input.spaceId) : null
  if (outsideFolders) return { inputSummary: `query=${query}`, outputPreview: outsideFolders, toolName: 'kb_search' }

  const organizationId = String(context.channel.organizationId)
  const { disclosureViewer, viewer, reviewedInstructionAgentIds } = await resolveKnowledgeAccessViewers(context)
  const publishedOnly = publishedOnlyKnowledgeRead(context, input.publishedOnly)
  // An email reply reads only its reviewed project: that narrowing is part of
  // the query, so the limit is spent inside it. Asking for another project there finds nothing.
  const reviewedProjectId = context.runContext?.emailTriggerReply?.scope.projectId ?? undefined
  const otherProject = Boolean(reviewedProjectId && input.projectId && input.projectId !== reviewedProjectId)

  // The shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md):
  // the run's readable spaces, pages and versions are admitted inside every
  // query, and the cards are read again under the same admission, so a page
  // this run may not read never takes one of its places.
  const result = await searchDocumentsOnce(context.prisma, {
    organizationId,
    viewer,
    disclosureViewer,
    publishedOnly,
    projectId: reviewedProjectId ?? input.projectId,
    spaceId: input.spaceId,
    ...(fence || otherProject ? { spaceIds: otherProject ? [] : fence ?? [] } : {}),
    taskId: input.taskId,
  }, {
    query,
    mode: 'hybrid',
    limit: clampKbSearchLimit(input.limit),
    embedQuery: (text) => resolveQueryEmbedding(context, text),
    embeddingModel: context.modelClient?.embeddingModel ?? null,
  })

  // One read per distinct space: what the email-reply confinement checks and
  // the provenance every snippet carries.
  const provider = createNativeKnowledgeProvider(context.prisma)
  const spaceIds = [...new Set(result.hits.map(({ match }) => match.page.spaceId))]
  const spaces = new Map((await Promise.all(spaceIds.map((id) => provider.getSpace(organizationId, id))))
    .filter((space): space is KnowledgeSpaceRecord => space !== null).map((space) => [space.id, space]))
  const readableHits = result.hits.flatMap(({ match, snippet }) => {
    const { page } = match
    const space = spaces.get(page.spaceId)
    const confined = websiteChatSpaceAllowed(context, page.spaceId) && emailReplyKnowledgePageAllowed(context, page)
      && space !== undefined && emailReplyKnowledgeSpaceAllowed(context, space) && canReadSpace(space, viewer)
      && (!context.runContext?.emailTriggerReply || page.publishedVersion !== null
        && emailReplyKnowledgeVersionAllowed(context, page.publishedVersion, reviewedInstructionAgentIds))
    return confined ? [{ page, snippet }] : []
  })

  if (readableHits.length === 0) {
    const filters = [fence ? 'channel folders' : null, input.spaceId ? 'space' : null,
      input.projectId ? 'project' : null, input.taskId ? 'ticket' : null].filter(Boolean)
    const scope = filters.length ? `Accessible pages with these filters: ${filters.join(', ')}.`
      : 'Accessible knowledge pages across spaces; no space, project or ticket filter was supplied.'
    return {
      inputSummary: `query=${query}`,
      knowledgeDiscovery: { kind: 'search', matches: 0 },
      outputPreview: `No knowledge-base pages matched "${query}".\nSearch scope: ${scope} `
        + 'This is a search miss, not proof that no document exists.',
      toolName: 'kb_search',
    }
  }

  // A snippet is content. Every space a returned hit came from is provenance,
  // so exactly those spaces and versions are recorded before the snippets
  // reach the model.
  recordKnowledgeSpaceRead(context, [...new Set(readableHits.map((hit) => hit.page.spaceId))]
    .flatMap((id) => spaces.get(id) ?? []))
  for (const hit of readableHits) await recordPageVersionRead(context, hit.page)
  const posted = input.present ? await postReferenceList(context, {
    kind: 'documents', publishedOnly, pageIds: readableHits.map(hit => hit.page.id),
  }) : null

  const lines = readableHits.map((hit, index) =>
    [
      `${index + 1}. ${formatNessieResourceLink({
        kind: 'document', id: hit.page.id, name: knowledgePageCaption(hit.page), spaceId: hit.page.spaceId,
      })}`,
      `   pageId=${hit.page.id} spaceId=${hit.page.spaceId} kind=${hit.page.kind} status=${hit.page.status}`,
      `   publishedVersionId=${hit.page.publishedVersionId ?? 'none'}`,
      `   ${truncate(hit.snippet, 240)}`,
    ].join('\n'),
  )

  return {
    inputSummary: `query=${query}`,
    knowledgeDiscovery: { kind: 'search', matches: readableHits.length },
    outputPreview: [...lines, ...(posted ? [posted] : [])].join('\n'),
    toolName: 'kb_search',
  }
}

export const runKbPageReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: { pageId: string; versionId?: string; offset?: unknown; limit?: unknown; publishedOnly?: boolean }
    & DocumentReadInput,
  dependencies: PageReadDependencies = {},
): Promise<ToolExecutionResult> => {
  const pageId = input.pageId.trim()
  if (!pageId) {
    throw new Error('pageId is required.')
  }
  const refused = (outputPreview: string): ToolExecutionResult =>
    ({ inputSummary: `pageId=${pageId}`, outputPreview, toolName: 'kb_page_read' })

  const readable = await openReadablePage(context, pageId, undefined, {
    directDocumentShare: Boolean(context.consumedSources?.recordAdmittedVersion),
  })
  if ('refused' in readable) return refused(readable.refused)
  const { page: originalPage, space } = readable
  const publishedOnly = publishedOnlyKnowledgeRead(context, input.publishedOnly)

  const selectedVersionId = input.versionId?.trim()
    || originalPage.publishedVersionId
    || originalPage.latestVersion?.id
  if (!selectedVersionId) return refused('This page has no readable version yet.')
  if (publishedOnly && selectedVersionId !== originalPage.publishedVersionId) {
    return refused('Read this page’s published version in this email review; pending drafts are not admitted.')
  }
  const version = await loadReadableVersion(context, readable, selectedVersionId)
  if ('refused' in version) return refused(version.refused)
  // A native document may retain its imported file. A page-only read uses the admitted native body.
  if (readable.directShare && version.attachmentId && version.body === null) return refused(ACCESS_DENIED_MESSAGE)
  const holdsMetadata = !readable.directShare && !publishedOnly
    && await canReadPageVersions(context, originalPage, readable.disclosureViewer)
  const page = holdsMetadata ? originalPage : { ...originalPage,
    title: knowledgeVersionCaption(version.body) || originalPage.id, labels: [],
  }
  const currentAttachmentId = page.kind === 'file' && holdsMetadata ? page.latestVersion?.attachmentId : undefined
  const attachmentLines = page.kind === 'file'
    ? [version.attachmentId ? `attachmentId=${version.attachmentId}` : '',
      currentAttachmentId && currentAttachmentId !== version.attachmentId
        ? `currentAttachmentId=${currentAttachmentId}` : '']
      .filter(Boolean) : []

  // Past every gate: stamp this exact source before any bytes or extracted
  // text enter the model. Older versions are neither authorized nor recorded.
  if (readable.directShare) {
    context.consumedSources!.add({ scopeType: 'knowledge_page_share', scopeId: readable.directShare.id })
  } else recordKnowledgeSpaceRead(context, [space])
  if (holdsMetadata) await recordPageVersionRead(context, originalPage)
  recordKnowledgeVersionRead(context, version, space.id, readable.directShare)
  // In the room, reading the whole page — only now that every gate passed.
  await announcePageRead(context, originalPage)

  if (version.attachmentId && !readable.directShare) {
    const file = await context.prisma.attachment.findUnique({ where: { id: version.attachmentId,
      organizationId: String(context.channel.organizationId) } })
    if (file && (requestsDocumentSections(input) || file.sizeBytes > BigInt(DIRECT_DOCUMENT_READ_MAX_BYTES))) {
      const origin = buildWorkerKnowledgeOrigin(context)
      if (!origin) throw new Error('Preparing a whole document requires an originating person and selected team.')
      const lines = await readPreparedDocument(context, file, { kind: 'knowledge', pageId,
        versionId: version.id, origin, requestRunId: context.run.id,
        allowExternalProcessing: context.runContext?.run.personalInferenceSnapshot == null }, input)
      return { toolName: 'kb_page_read', knowledgeDiscovery: { kind: 'read' }, inputSummary: `pageId=${pageId} versionId=${version.id}`,
        outputPreview: [`pageId=${pageId} versionId=${version.id}`, ...attachmentLines, ...lines].join('\n') }
    }
  } else if (requestsDocumentSections({ ...input,
    action: input.action === 'read' ? undefined : input.action })) {
    throw new Error('Section controls apply to uploaded files. For this native document, call kb_page_read '
      + `with pageId="${pageId}", versionId="${version.id}" and offset=0; omit action, section, query, `
      + 'question, researchId and retry. Then follow the returned nextOffset.')
  }

  const plain = readable.directShare
    ? htmlToPlainText(version.body ?? '') : await versionPlainText(context, version, dependencies)
  const { offset, end, body, nextOffset } = sliceDocumentRevision(plain, input)

  const lines = [
    `Title: ${formatNessieResourceLink({ kind: 'document', id: page.id, name: knowledgePageCaption(page), spaceId: page.spaceId })}`,
    `pageId=${page.id} spaceId=${page.spaceId} `
      + `${holdsMetadata ? `status=${page.status} ` : version.id === page.publishedVersionId ? 'status=published ' : ''}`
      + `kind=${page.kind}`,
    `publishedVersionId=${page.publishedVersionId ?? 'none'}`,
    `versionId=${version.id} versionNumber=${version.versionNumber}`,
    ...attachmentLines,
    `characters=${Math.min(offset, plain.length)}-${end} of ${plain.length} nextOffset=${nextOffset ?? 'none'}`,
    `Labels: ${page.labels.length ? page.labels.join(', ') : '(none)'}`,
    '',
    body || '(This page has no content yet.)',
  ]

  return {
    inputSummary: `pageId=${pageId} versionId=${version.id} offset=${offset}`,
    knowledgeDiscovery: { kind: 'read' },
    outputPreview: lines.join('\n'),
    toolName: 'kb_page_read',
  }
}

// Renders a page tree as an indented outline, depth-first, following the
// provider's own ordering (parentPageId, then position, then title) for
// sibling order at every level.
const renderPageTree = (nodes: KnowledgePageTreeNode[], spaceId: string): string => {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const roots = nodes.filter((node) => !node.parentPageId || !byId.has(node.parentPageId))
  const lines: string[] = []
  const walk = (node: KnowledgePageTreeNode, depth: number): void => {
    lines.push(`${'  '.repeat(depth)}- `
      + `${formatNessieResourceLink({ kind: 'document', id: node.id, name: knowledgePageCaption(node), spaceId })} `
      + `(pageId=${node.id}, kind=${node.kind}, status=${node.status}, `
      + `publishedVersionId=${node.publishedVersionId ?? 'none'})`)
    for (const childId of node.childPageIds) {
      const child = byId.get(childId)
      if (child) walk(child, depth + 1)
    }
  }
  for (const root of roots) walk(root, 0)
  return lines.join('\n')
}

// Flat listing (no tree — a ticket's documents sit under one folder, not a
// space-wide hierarchy) of the pages bound to a ticket. Access is enforced
// per distinct space the returned pages belong to (cached, since in practice
// they all share the ticket's one "Project Documents" space) rather than by
// loading a SpaceViewer-filtered tree, because the KnowledgeProvider has no
// taskId-scoped list method — this queries knowledgePage directly and reuses
// the shared mapPage/pageInclude shape.
const runKbListByTaskTool = async (
  context: BuiltinToolRuntimeContext,
  organizationId: string,
  disclosureViewer: Awaited<ReturnType<typeof resolveKnowledgeDisclosureViewer>>,
  viewer: SpaceViewer,
  taskId: string,
  publishedOnly: boolean,
  reviewedInstructionAgentIds: ReadonlySet<string>,
): Promise<ToolExecutionResult> => {
  const provider = createNativeKnowledgeProvider(context.prisma)
  const rows = await context.prisma.knowledgePage.findMany({
    where: { taskId, organizationId, deletedAt: null, status: { not: 'archived' } },
    include: pageInclude,
    orderBy: [{ createdAt: 'asc' }],
  })
  const pages = rows.map((row) => mapPage(row))

  const spaceCache = new Map<string, KnowledgeSpaceRecord | null>()
  const visible: KnowledgePageRecord[] = []
  for (const page of pages) {
    let space = spaceCache.get(page.spaceId)
    if (space === undefined) {
      space = await provider.getSpace(organizationId, page.spaceId)
      spaceCache.set(page.spaceId, space)
    }
    if (space && websiteChatSpaceAllowed(context, space.id) && emailReplyKnowledgeSpaceAllowed(context, space)
      && canReadSpace(space, viewer) && emailReplyKnowledgePageAllowed(context, page)) {
      const readable = await readableKnowledgePage(provider, page, disclosureViewer, publishedOnly)
      if (readable && (!context.runContext?.emailTriggerReply || readable.publishedVersion
        && emailReplyKnowledgeVersionAllowed(context, readable.publishedVersion, reviewedInstructionAgentIds))) {
        visible.push(readable)
      }
    }
  }

  if (visible.length === 0) {
    return {
      inputSummary: `taskId=${taskId}`,
      outputPreview: 'No accessible documents are filed under this ticket.',
      toolName: 'kb_list',
    }
  }

  // A title names what exists somewhere the room may not reach, so a listing is
  // provenance too — cheaply, since a space the destination already implies
  // contributes nothing to the basis.
  recordKnowledgeSpaceRead(
    context,
    [...spaceCache.values()].filter((space): space is KnowledgeSpaceRecord => space !== null),
  )
  for (const page of visible) await recordPageVersionRead(context, page)

  const lines = visible.map(
    (page, index) => `${index + 1}. `
      + `${formatNessieResourceLink({ kind: 'document', id: page.id, name: knowledgePageCaption(page), spaceId: page.spaceId })} `
      + `(pageId=${page.id}, kind=${page.kind}, status=${page.status}, `
      + `publishedVersionId=${page.publishedVersionId ?? 'none'})`,
  )
  return { inputSummary: `taskId=${taskId}`, outputPreview: lines.join('\n'), toolName: 'kb_list' }
}

export const runKbListTool = async (
  context: BuiltinToolRuntimeContext,
  input: { spaceId?: string; taskId?: string; publishedOnly?: boolean },
): Promise<ToolExecutionResult> => {
  const inputSummary = input.taskId ? `taskId=${input.taskId}` : input.spaceId ? `spaceId=${input.spaceId}` : 'spaces'
  const outsideFolders = websiteChatHasNoFolders(context) ? NO_FOLDERS_ON_THIS_CHANNEL
    : input.spaceId && !input.taskId ? websiteChatSpaceRefusal(context, input.spaceId) : null
  if (outsideFolders) return { inputSummary, outputPreview: outsideFolders, toolName: 'kb_list' }
  const organizationId = String(context.channel.organizationId)
  const provider = createNativeKnowledgeProvider(context.prisma)
  const { disclosureViewer, viewer, reviewedInstructionAgentIds } = await resolveKnowledgeAccessViewers(context)
  const publishedOnly = publishedOnlyKnowledgeRead(context, input.publishedOnly)

  if (input.taskId) {
    return runKbListByTaskTool(context, organizationId, disclosureViewer, viewer, input.taskId, publishedOnly,
      reviewedInstructionAgentIds)
  }

  if (!input.spaceId) {
    // Unlike the human UI, an agent has no separate My Docs pin. Its catalogue
    // must therefore include every space the effective principal can read,
    // including their own personal space.
    const scope = context.runContext?.emailTriggerReply?.scope
    if (scope && !scope.projectId) {
      return { inputSummary: 'spaces', outputPreview: 'No additional project documents were reviewed.', toolName: 'kb_list' }
    }
    // A website visitor's wake lists its channel's folders, and only the ones it may read.
    const fence = websiteChatAnswerSpaceIds(context)
    const candidates = fence
      ? (await Promise.all(fence.map((id) => provider.getSpace(organizationId, id))))
        .filter((space): space is KnowledgeSpaceRecord => space !== null && canReadSpace(space, viewer))
      : (await provider.listSpaces({
        includePersonal: !scope,
        ...(scope ? { projectId: scope.projectId, excludeAgentOwned: true } : {}),
        limit: MAX_LIST_SPACES,
        organizationId,
        viewer,
      })).data
    const spaces = candidates.filter(space => emailReplyKnowledgeSpaceAllowed(context, space))
    if (spaces.length === 0) {
      return {
        inputSummary: 'spaces',
        outputPreview: 'No knowledge-base spaces are accessible to you.',
        toolName: 'kb_list',
      }
    }
    // A catalogue says only which spaces the agent can reach; it does not put
    // their contents in context. Recording it can add a personal user scope
    // and withhold an ordinary shared-channel reply, so catalogue listing never
    // contributes provenance. The task-scoped page-list path remains recorded.
    const lines = spaces.map(
      (space, index) => `${index + 1}. ${formatNessieResourceLink({ kind: 'space', id: space.id, name: space.name })} `
        + `(spaceId=${space.id}, visibility=${space.visibility})`,
    )
    return { inputSummary: 'spaces', outputPreview: lines.join('\n'), toolName: 'kb_list' }
  }

  const spaceId = input.spaceId
  const space = await provider.getSpace(organizationId, spaceId)
  if (!space) {
    return {
      inputSummary: `spaceId=${spaceId}`,
      outputPreview: `Knowledge space not found: ${spaceId}`,
      toolName: 'kb_list',
    }
  }
  if (!emailReplyKnowledgeSpaceAllowed(context, space) || !canReadSpace(space, viewer)) {
    return {
      inputSummary: `spaceId=${spaceId}`,
      outputPreview: 'You do not have access to this knowledge space.',
      toolName: 'kb_list',
    }
  }

  const pages = await provider.listPages({ disclosureViewer, organizationId, spaceId })
  const visiblePages = (
    await Promise.all(pages.map(async (page) => {
      if (!emailReplyKnowledgePageAllowed(context, page)) return null
      const readable = await readableKnowledgePage(provider, page, disclosureViewer, publishedOnly)
      return readable && (!context.runContext?.emailTriggerReply || readable.publishedVersion
        && emailReplyKnowledgeVersionAllowed(context, readable.publishedVersion, reviewedInstructionAgentIds))
        ? readable : null
    })))
    .filter((page): page is KnowledgePageTreeNode => page !== null)
  recordKnowledgeSpaceRead(context, [space])
  for (const page of visiblePages) await recordPageVersionRead(context, page)
  if (visiblePages.length === 0) {
    return {
      inputSummary: `spaceId=${spaceId}`,
      outputPreview: `${formatNessieResourceLink({ kind: 'space', id: spaceId, name: space.name })} has no readable `
        + (publishedOnly ? 'published pages in this scope.' : 'pages in this scope.'),
      toolName: 'kb_list',
    }
  }

  return {
    inputSummary: `spaceId=${spaceId}`, toolName: 'kb_list',
    outputPreview: `${formatNessieResourceLink({ kind: 'space', id: spaceId, name: space.name })}\n`
      + renderPageTree(readablePageTree(visiblePages), spaceId),
  }
}
