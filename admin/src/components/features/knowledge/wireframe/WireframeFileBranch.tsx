import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { parseDocumentPackage } from '@nessie/schemas'
import { useKnowledgePage } from '../../../../facades/knowledge/hooks'
import { knowledgeDocumentPath } from '../../../../navigation/knowledge-document-path'
import { type SidebarBranchAdapter, type SidebarMenuChildren, type SidebarMenuItem } from '../../../shared/sidebar-menu'
import { useWireframeFileRoute } from './file-route'

type Params = { packageId: string; spaceId: string; documentPath?: string[]; onSelect?: () => void }

/** Shared by the Documents tree, project menu, and the compact package file menu. */
export const WireframeFileBranch: SidebarBranchAdapter<Params> = ({ params, children }) => {
  const { t } = useTranslation('knowledgeContent')
  const query = useKnowledgePage(params.packageId)
  const route = useWireframeFileRoute(params.packageId)
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  useEffect(() => { setClosed(new Set()) }, [route.path])
  const content = useMemo(() => {
    try { return query.data?.latestVersion?.body ? parseDocumentPackage(query.data.latestVersion.body) : null }
    catch { return null }
  }, [query.data?.latestVersion?.body])
  let state: SidebarMenuChildren
  if (query.isLoading) state = { status: 'loading', label: t('wireframe.opening') }
  else if (query.isError || !content) state = { status: 'error', message: t('wireframe.loadError'),
    retryLabel: t('wireframe.retry'), onRetry: () => { void query.refetch() } }
  else {
    const files = Object.keys(content.files).sort()
    const folders = new Set(['content/components'])
    for (const file of files) {
      const parts = file.split('/')
      for (let count = 2; count < parts.length; count++) folders.add(parts.slice(0, count).join('/'))
    }
    // Existing modules may use a capital C; show their actual folder only once.
    if ([...folders].some(folder => folder === 'content/Components')) folders.delete('content/components')
    const rows = (parent: string): SidebarMenuItem[] => {
      const direct = (path: string) => path.slice(0, path.lastIndexOf('/')) === parent
      return [
        ...[...folders].filter(direct).sort().map((folder): SidebarMenuItem => {
          const name = folder.split('/').at(-1)!
          const label = /^components$/iu.test(name) ? t('wireframe.components')
            : name === 'pages' ? t('wireframe.pages') : name
          const expanded = !closed.has(folder)
          const toggle = () => setClosed(current => {
            const next = new Set(current); if (next.has(folder)) next.delete(folder); else next.add(folder); return next
          })
          return { id: `wf-folder:${params.packageId}:${folder}`, kind: 'row', label, leading: { icon: 'folder' },
            data: { 'data-wireframe-folder': folder }, onSelect: toggle,
            expansion: { mode: 'controlled', expanded, onToggle: toggle,
              labels: { expand: t('wireframe.expand', { name: label }), collapse: t('wireframe.collapse', { name: label }) } },
            children: { status: 'ready', items: rows(folder) } }
        }),
        ...files.filter(direct).map((path): SidebarMenuItem => ({
          id: `wf-file:${params.packageId}:${path}`, kind: 'row', label: path.split('/').at(-1)!,
          leading: { icon: 'fileText' }, data: { 'data-wireframe-file': path },
          selection: route.path === path ? 'current' : undefined,
          onSelect: () => {
            route.select(path, params.documentPath
              ? knowledgeDocumentPath(route.location.pathname, params.spaceId, params.documentPath) : undefined)
            params.onSelect?.()
          },
        })),
      ]
    }
    state = { status: 'ready', items: rows('content') }
  }
  return children(state)
}
