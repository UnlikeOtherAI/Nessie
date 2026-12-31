import type { QueryClient } from '@tanstack/react-query'
import type { KnowledgeDirectoryPage, KnowledgeDirectorySpace, KnowledgePageSummary,
  KnowledgeRoot, KnowledgeVirtualRow, KnowledgeSharedRow, KnowledgeItemInfo, KnowledgeSpaceResponse, KnowledgeHome } from '@nessie/schemas'
import type { KnowledgePageRecord } from './hooks'
import type { RecentKnowledgePage } from './recent-pages-hooks'
import { retireAgentDocumentHome } from '../agents/document-access'
import { knowledgeKeys } from './keys'

type VersionHead = { id: string; draftRevision?: number } | null | undefined
export const sameKnowledgeVersion = (left: VersionHead, right: VersionHead): boolean =>
  left?.id === right?.id && (left?.draftRevision ?? 0) === (right?.draftRevision ?? 0)

type Row = { id: string }
const replace = <T extends Row>(rows: T[], id: string, row: T | null): T[] =>
  row ? rows.some(item => item.id === id) ? rows.map(item => item.id === id ? row : item) : [...rows, row]
    : rows.filter(item => item.id !== id)

const patchFolderHome = (home: KnowledgeHome, id: string, result: KnowledgeDirectoryPage | null): KnowledgeHome => {
  const index = home.parentPath.findIndex(parent => parent.id === id)
  return result && index >= 0 ? { ...result.home,
    parentPath: [...result.home.parentPath, { id, title: result.page.title }, ...home.parentPath.slice(index + 1)],
  } : home
}

type VirtualPage<T> = { data: T[]; meta?: unknown }
type VirtualPages<T> = { pages: VirtualPage<T>[]; pageParams: unknown[] }
const patchVirtual = <T extends Row>(previous: VirtualPages<T> | undefined, id: string, row: T | null)
: VirtualPages<T> | undefined => {
  if (!previous) return previous
  const found = previous.pages.some(page => page.data.some(item => item.id === id))
  return { ...previous, pages: previous.pages.map((page, index) => ({ ...page,
    data: found || index === 0 ? replace(page.data, id, found
      ? page.data.some(item => item.id === id) ? row : null : row) : page.data })) }
}

/** Patch only already-loaded entitled corpora; a hidden private-space row never enters an ordinary tree. */
export const cacheKnowledgePage = (cache: QueryClient, id: string, result: KnowledgeDirectoryPage | null): void => {
  cache.setQueryData(knowledgeKeys.pageDirectory(id), Boolean(result))
  const accessKey = knowledgeKeys.itemAccess(id)
  if (cache.getQueryState(accessKey)) cache.setQueryData(accessKey, result)
  const page = result?.page ?? null
  for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.pagesAll })) {
    if (!Array.isArray(query.state.data)) continue
    const key = query.queryKey
    const sameSpace = page?.spaceId === key[1]
    const sharedRoot = key[2] === 'shared' ? key[3] : key[2] === 'summaries' && key[3] === 'shared' ? key[4] : null
    const belongs = sameSpace && (sharedRoot
      ? page?.id === sharedRoot || result?.home.parentPath.some(parent => parent.id === sharedRoot)
      : result?.listInSpace)
    cache.setQueryData<KnowledgePageSummary[]>(key, rows => {
      if (!rows) return rows
      if (sharedRoot === id && !page) return []
      const next = replace(rows, id, belongs ? page : null)
      // Parent child ids derive from the same loaded rows after a move/create/delete.
      return next.map(row => ({ ...row, childPageIds: next.filter(child => child.parentPageId === row.id)
        .map(child => child.id) }))
    })
  }
  // Keep the write revision paired with its body until the full version arrives.
  cache.setQueryData<KnowledgePageRecord | null>(knowledgeKeys.page(id), previous => previous && page
    ? { ...previous, title: page.title, summary: page.summary, status: page.status, parentPageId: page.parentPageId,
      spaceId: page.spaceId, updatedAt: page.updatedAt,
      revision: sameKnowledgeVersion(previous.latestVersion, page.latestVersion) ? page.revision : previous.revision }
    : page ? previous : null)

  cache.setQueryData<KnowledgeItemInfo | null>(knowledgeKeys.pageInfo(id), previous => previous && page && result
    ? { ...previous, title: page.title, updatedAt: page.updatedAt, home: result.home } : previous ? null : undefined)
  for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.recentPagesAll })) {
    const visible = page && result?.listInSpace && page.kind !== 'folder' && query.queryKey[1] === page.projectId
    const row = visible && result ? { id, spaceId: page.spaceId, title: page.title, kind: page.kind,
      status: page.status, updatedAt: page.updatedAt, spaceName: result.home.spaceName } : null
    cache.setQueryData<RecentKnowledgePage[]>(query.queryKey, previous => previous
      ? replace(previous, id, row).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
        .slice(0, Number(query.queryKey[2])) : previous)
  }
  const virtual: KnowledgeVirtualRow | null = page && result?.listInSpace && page.kind !== 'folder'
    ? { id: page.id, title: page.title, kind: page.kind, status: page.status,
      mime: page.mime ?? null, sizeBytes: page.sizeBytes ?? null, createdBy: page.createdBy,
      createdAt: page.createdAt, updatedAt: page.updatedAt,
      indexing: page.indexing ?? { state: 'not_applicable' }, home: result.home } : null
  for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.latestAll })) {
    const scope = query.queryKey[1]
    const row = virtual && (scope === 'organization' || scope === page?.projectId) ? virtual : null
    cache.setQueryData<VirtualPages<KnowledgeVirtualRow>>(query.queryKey, previous => patchVirtual(previous, id, row))
  }
  cache.setQueryData<VirtualPages<KnowledgeSharedRow>>(knowledgeKeys.sharedWithMe,
    previous => patchVirtual(previous, id, result?.shared ?? null))
  cache.setQueriesData<KnowledgeItemInfo | null>({ queryKey: knowledgeKeys.pageAll,
    predicate: query => query.queryKey[2] === 'info',
  }, previous => previous ? { ...previous, home: patchFolderHome(previous.home, id, result) } : previous)
  // Existing virtual home paths retain folder captions: patch that one segment.
  for (const family of [knowledgeKeys.latestAll, knowledgeKeys.sharedWithMe]) {
    cache.setQueriesData<VirtualPages<KnowledgeVirtualRow>>({ queryKey: family }, previous => previous && ({
      ...previous, pages: previous.pages.map(batch => ({ ...batch, data: batch.data.map(row => ({ ...row,
        home: patchFolderHome(row.home, id, result) })) })),
    }))
  }
}

export const cacheKnowledgeSpace = (
  cache: QueryClient, id: string, result: KnowledgeDirectorySpace | null, preservePageAccess = false,
): void => {
  cache.setQueryData(knowledgeKeys.space(id), result?.space ?? null)
  cache.setQueriesData<KnowledgeSpaceResponse | null>({ queryKey: knowledgeKeys.spaces,
    predicate: query => query.queryKey[1] === 'project-documents',
  }, previous => previous?.id === id ? result?.space ?? null : previous)
  cache.setQueryData<KnowledgeItemInfo | null>(knowledgeKeys.spaceInfo(id), previous => previous && result
    ? { ...previous, title: result.space.name, updatedAt: result.space.updatedAt } : previous ? null : undefined)
  cache.setQueriesData<RecentKnowledgePage[]>({ queryKey: knowledgeKeys.recentPagesAll }, previous => previous?.flatMap(
    row => row.spaceId !== id ? [row] : result ? [{ ...row, spaceName: result.space.name }] : [],
  ))
  cache.setQueriesData<KnowledgeItemInfo | null>({ queryKey: knowledgeKeys.pageAll,
    predicate: query => query.queryKey[2] === 'info',
  }, previous => previous?.home.spaceId === id ? result ? { ...previous,
    home: { ...previous.home, spaceName: result.space.name, projectName: result.root.projectName },
    access: previous.access.mode === 'space' ? { ...previous.access, spaceName: result.space.name } : previous.access,
  } : preservePageAccess ? previous : null : previous)
  cache.setQueryData<KnowledgeRoot>(knowledgeKeys.root, previous => {
    if (!previous) return previous
    const root = result?.root
    const projects = previous.projects.filter(project => project.space.spaceId !== id)
    if (root && result.rootKind === 'project' && root.projectName) projects.push({
      projectId: root.projectId, projectName: root.projectName, space: root })
    const patchRoots = (rows: KnowledgeRoot['shared'], kind: string) => root && result?.rootKind === kind
      ? [...rows.filter(row => row.spaceId !== id), root].sort((a,b) => a.name.localeCompare(b.name))
      : rows.filter(row => row.spaceId !== id)
    return { ...previous, myDocuments: root && result?.rootKind === 'personal'
      ? root : previous.myDocuments,
    projects: projects.sort((a,b) => a.projectName.localeCompare(b.projectName)),
    shared: patchRoots(previous.shared, 'shared'), agentHomes: patchRoots(previous.agentHomes, 'agent') }
  })
  if (!result) {
    retireAgentDocumentHome(cache, id)
    for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.pages(id) })) {
      if (!Array.isArray(query.state.data)) continue
      for (const page of query.state.data as KnowledgePageSummary[]) {
        if (!preservePageAccess) cache.setQueryData(knowledgeKeys.page(page.id), null)
      }
    }
    cache.setQueriesData<KnowledgePageSummary[]>({ queryKey: knowledgeKeys.pages(id) }, previous =>
      Array.isArray(previous) ? [] : previous)
  }
  for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.spaces })) {
    const previous = query.state.data as { data?: { id: string }[] } | undefined
    if (!Array.isArray(previous?.data)) continue
    const scope = query.queryKey[1]
    const included = result && (scope === 'organization' || scope === result.space.projectId)
      && result.rootKind !== 'personal'
    cache.setQueryData(query.queryKey, { ...previous,
      data: replace(previous.data, id, included ? result.space : null) })
  }
  for (const family of [knowledgeKeys.latestAll, knowledgeKeys.sharedWithMe]) {
    cache.setQueriesData<VirtualPages<KnowledgeVirtualRow>>({ queryKey: family }, previous => previous && ({
      ...previous, pages: previous.pages.map(batch => ({ ...batch, data: batch.data.flatMap(row =>
        row.home.spaceId !== id ? [row] : !result ? [] : [{ ...row, home: { ...row.home,
          spaceName: result.root.name, projectName: result.root.projectName } }]) })),
    }))
  }
}

/** Snapshot loaded page IDs before a space or ancestor grant is retired. */
export const loadedKnowledgePages = (cache: QueryClient, spaceId: string, ancestorId?: string): string[] => {
  const ids = new Set<string>()
  const parents = new Map<string, string | null>()
  const remember = (page: { id: string; spaceId: string; parentPageId: string | null }) => {
    if (page.spaceId === spaceId) parents.set(page.id, page.parentPageId)
  }
  for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.pages(spaceId) })) {
    if (Array.isArray(query.state.data)) for (const page of query.state.data as KnowledgePageSummary[]) remember(page)
  }
  for (const query of cache.getQueryCache().findAll({ queryKey: knowledgeKeys.pageAll })) {
    const data = query.state.data as KnowledgePageRecord | KnowledgeItemInfo | KnowledgeDirectoryPage | null | undefined
    if (!data || typeof data !== 'object') continue
    if ('home' in data) {
      if (data.home.spaceId === spaceId
        && (!ancestorId || data.home.parentPath.some(parent => parent.id === ancestorId))) {
        ids.add('page' in data ? data.page.id : data.id)
      }
    } else if ('parentPageId' in data) remember(data)
  }
  for (const [id, parentId] of parents) {
    let parent = parentId
    const visited = new Set<string>()
    while (ancestorId && parent && parent !== ancestorId && !visited.has(parent)) {
      visited.add(parent)
      parent = parents.get(parent) ?? null
    }
    if (!ancestorId || parent === ancestorId) ids.add(id)
  }
  for (const family of [knowledgeKeys.latestAll, knowledgeKeys.sharedWithMe]) {
    for (const query of cache.getQueryCache().findAll({ queryKey: family })) {
      const data = query.state.data as VirtualPages<KnowledgeVirtualRow> | undefined
      for (const batch of data?.pages ?? []) for (const row of batch.data) {
        if (row.home.spaceId === spaceId
          && (!ancestorId || row.home.parentPath.some(parent => parent.id === ancestorId))) {
          ids.add(row.id)
        }
      }
    }
  }
  return [...ids].filter(id => id !== ancestorId)
}
