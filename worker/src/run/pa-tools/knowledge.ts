import {
  canReadSpace,
  canReadKnowledgePageVersion,
  createNativeKnowledgeProvider,
  mapPage,
  pageInclude,
  searchNativePagesHybrid,
  type KnowledgePageRecord,
  type KnowledgePageTreeNode,
  type KnowledgeSpaceRecord,
  type SpaceViewer,
} from '@nessie/knowledge'
import { attributionFromActorContext, type DisclosureViewer } from '@nessie/runtime'
import { formatNessieResourceLink } from '../nessie-resource-link.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  loadReadableVersion,
  openReadablePage,
  resolveKnowledgeAccessViewers,
  versionPlainText,
  type PageReadDependencies,
} from './knowledge-page-gate.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from './knowledge-basis.js'
import { truncate } from './tool-output.js'

export { resolveKnowledgeAccessViewers, type KnowledgeAccessViewers } from './knowledge-page-gate.js'

const MAX_KB_SEARCH_LIMIT = 8
const DEFAULT_KB_SEARCH_LIMIT = 5
const DEFAULT_PAGE_READ_CHARS = 12_000
const MAX_PAGE_READ_CHARS = 20_000
const MAX_LIST_SPACES = 50

export const resolveKnowledgeDisclosureViewer = async (
  context: BuiltinToolRuntimeContext,
): Promise<DisclosureViewer> => (await resolveKnowledgeAccessViewers(context)).disclosureViewer

export const canReadPageVersions = async (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
  disclosureViewer?: Awaited<ReturnType<typeof resolveKnowledgeDisclosureViewer>>,
): Promise<boolean> => {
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

export const recordPageVersionRead = (
  context: BuiltinToolRuntimeContext,
  page: KnowledgePageRecord,
): void => {
  for (const version of [page.latestVersion, page.publishedVersion]) {
    if (version) recordKnowledgeVersionRead(context, version)
  }
}

export const clampKbSearchLimit = (value: unknown): number => {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return DEFAULT_KB_SEARCH_LIMIT
  return Math.min(Math.max(Math.trunc(parsed), 1), MAX_KB_SEARCH_LIMIT)
}

// Best-effort query embedding for the hybrid search's semantic channel. A
// missing model client (not every runtime context carries one) or a failed
// embed call degrades kb_search to lexical-only search rather than failing
// the tool call outright — never blocks the agent from searching.
const resolveQueryEmbedding = async (
  context: BuiltinToolRuntimeContext,
  query: string,
): Promise<number[] | null> => {
  if (!context.modelClient) return null
  try {
    return await context.modelClient.embed(query, {
      usage: attributionFromActorContext(context.actorContext, {
        agentId: context.agentId,
        agentKind: context.agentKind,
        runId: context.run.id,
      }),
    })
  } catch (error) {
    console.warn('kb_search: query embedding failed, degrading to lexical-only', error)
    return null
  }
}

export const runKbSearchTool = async (
  context: BuiltinToolRuntimeContext,
  input: { query: string; spaceId?: string; projectId?: string; taskId?: string; limit?: unknown },
): Promise<ToolExecutionResult> => {
  const query = input.query.trim()
  if (!query) {
    throw new Error('query is required.')
  }

  const organizationId = String(context.channel.organizationId)
  const limit = clampKbSearchLimit(input.limit)
  const { disclosureViewer, viewer } = await resolveKnowledgeAccessViewers(context)
  const queryEmbedding = await resolveQueryEmbedding(context, query)

  const result = await searchNativePagesHybrid(context.prisma, {
    disclosureViewer,
    organizationId,
    query,
    queryEmbedding,
    viewer,
    projectId: input.projectId,
    spaceId: input.spaceId,
    taskId: input.taskId,
    limit,
  })

  const readableHits = (
    await Promise.all(result.data.map(async (hit) =>
      (await canReadPageVersions(context, hit.page, disclosureViewer)) ? hit : null)))
    .filter((hit): hit is (typeof result.data)[number] => hit !== null)

  if (readableHits.length === 0) {
    return {
      inputSummary: `query=${query}`,
      outputPreview: `No knowledge-base pages matched "${query}".`,
      toolName: 'kb_search',
    }
  }

  // A snippet is content. Every space a hit came from is provenance, so the
  // distinct spaces behind this page of results are recorded before the
  // snippets reach the model.
  const provider = createNativeKnowledgeProvider(context.prisma)
  const hitSpaceIds = [...new Set(readableHits.map((hit) => hit.page.spaceId))]
  const hitSpaces = (
    await Promise.all(hitSpaceIds.map((id) => provider.getSpace(organizationId, id)))
  ).filter((space): space is KnowledgeSpaceRecord => space !== null)
  recordKnowledgeSpaceRead(context, hitSpaces)
  for (const hit of readableHits) recordPageVersionRead(context, hit.page)

  const lines = readableHits.map((hit, index) =>
    [
      `${index + 1}. ${hit.page.title}`,
      `   pageId=${hit.page.id} spaceId=${hit.page.spaceId}`,
      `   ${formatNessieResourceLink({ kind: 'document', id: hit.page.id, name: hit.page.title, spaceId: hit.page.spaceId })}`,
      `   ${truncate(hit.snippet, 240)}`,
    ].join('\n'),
  )

  return {
    inputSummary: `query=${query}`,
    outputPreview: lines.join('\n'),
    toolName: 'kb_search',
  }
}

export const runKbPageReadTool = async (
  context: BuiltinToolRuntimeContext,
  input: { pageId: string; versionId?: string; offset?: unknown; limit?: unknown },
  dependencies: PageReadDependencies = {},
): Promise<ToolExecutionResult> => {
  const pageId = input.pageId.trim()
  if (!pageId) {
    throw new Error('pageId is required.')
  }
  const refused = (outputPreview: string): ToolExecutionResult =>
    ({ inputSummary: `pageId=${pageId}`, outputPreview, toolName: 'kb_page_read' })

  const readable = await openReadablePage(context, pageId)
  if ('refused' in readable) return refused(readable.refused)
  const { page, space } = readable

  const selectedVersionId = input.versionId?.trim()
    || page.publishedVersionId
    || page.latestVersion?.id
  if (!selectedVersionId) return refused('This page has no readable version yet.')
  const version = await loadReadableVersion(context, readable, selectedVersionId)
  if ('refused' in version) return refused(version.refused)

  // Past every gate: stamp this exact source before any bytes or extracted
  // text enter the model. Older versions are neither authorized nor recorded.
  recordKnowledgeSpaceRead(context, [space])
  recordKnowledgeVersionRead(context, version)

  const plain = await versionPlainText(context, version, dependencies)
  const rawOffset = Number(input.offset)
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0
  const rawLimit = Number(input.limit)
  const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, MAX_PAGE_READ_CHARS)
    : DEFAULT_PAGE_READ_CHARS
  const end = Math.min(offset + limit, plain.length)
  const body = plain.slice(Math.min(offset, plain.length), end)
  const nextOffset = end < plain.length ? end : null

  const lines = [
    `Title: ${page.title}`,
    `pageId=${page.id} spaceId=${page.spaceId} status=${page.status}`,
    formatNessieResourceLink({ kind: 'document', id: page.id, name: page.title, spaceId: page.spaceId }),
    `versionId=${version.id} versionNumber=${version.versionNumber}`,
    `characters=${Math.min(offset, plain.length)}-${end} of ${plain.length} nextOffset=${nextOffset ?? 'none'}`,
    `Labels: ${page.labels.length ? page.labels.join(', ') : '(none)'}`,
    '',
    body || '(This page has no content yet.)',
  ]

  return {
    inputSummary: `pageId=${pageId} versionId=${version.id} offset=${offset}`,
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
    lines.push(`${'  '.repeat(depth)}- ${node.title} (pageId=${node.id}) `
      + `${formatNessieResourceLink({ kind: 'document', id: node.id, name: node.title, spaceId })}`)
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
    if (space && canReadSpace(space, viewer)
      && await canReadPageVersions(context, page, disclosureViewer)) visible.push(page)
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
  for (const page of visible) recordPageVersionRead(context, page)

  const lines = visible.map(
    (page, index) => `${index + 1}. ${page.title} (pageId=${page.id}, kind=${page.kind}) `
      + `${formatNessieResourceLink({ kind: 'document', id: page.id, name: page.title, spaceId: page.spaceId })}`,
  )
  return { inputSummary: `taskId=${taskId}`, outputPreview: lines.join('\n'), toolName: 'kb_list' }
}

export const runKbListTool = async (
  context: BuiltinToolRuntimeContext,
  input: { spaceId?: string; taskId?: string },
): Promise<ToolExecutionResult> => {
  const organizationId = String(context.channel.organizationId)
  const provider = createNativeKnowledgeProvider(context.prisma)
  const { disclosureViewer, viewer } = await resolveKnowledgeAccessViewers(context)

  if (input.taskId) {
    return runKbListByTaskTool(context, organizationId, disclosureViewer, viewer, input.taskId)
  }

  if (!input.spaceId) {
    // Unlike the human UI, an agent has no separate My Docs pin. Its catalogue
    // must therefore include every space the effective principal can read,
    // including their own personal space.
    const result = await provider.listSpaces({
      includePersonal: true,
      limit: MAX_LIST_SPACES,
      organizationId,
      viewer,
    })
    if (result.data.length === 0) {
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
    const lines = result.data.map(
      (space, index) => `${index + 1}. ${space.name} (spaceId=${space.id}, visibility=${space.visibility}) `
        + `${formatNessieResourceLink({ kind: 'space', id: space.id, name: space.name })}`,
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
  if (!canReadSpace(space, viewer)) {
    return {
      inputSummary: `spaceId=${spaceId}`,
      outputPreview: 'You do not have access to this knowledge space.',
      toolName: 'kb_list',
    }
  }

  const pages = await provider.listPages({ disclosureViewer, organizationId, spaceId })
  const visiblePages = (
    await Promise.all(pages.map(async (page) =>
      (await canReadPageVersions(context, page, disclosureViewer)) ? page : null)))
    .filter((page): page is KnowledgePageTreeNode => page !== null)
  recordKnowledgeSpaceRead(context, [space])
  for (const page of visiblePages) recordPageVersionRead(context, page)
  if (visiblePages.length === 0) {
    return {
      inputSummary: `spaceId=${spaceId}`,
      outputPreview: `${space.name} has no pages yet. ${formatNessieResourceLink({ kind: 'space', id: spaceId, name: space.name })}`,
      toolName: 'kb_list',
    }
  }

  return {
    inputSummary: `spaceId=${spaceId}`, toolName: 'kb_list',
    outputPreview: `${space.name} ${formatNessieResourceLink({ kind: 'space', id: spaceId, name: space.name })}\n`
      + renderPageTree(visiblePages, spaceId),
  }
}
