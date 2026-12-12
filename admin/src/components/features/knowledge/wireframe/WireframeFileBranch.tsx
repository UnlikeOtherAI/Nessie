import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { parseDocumentPackage } from '@nessie/schemas'
import { useKnowledgePage } from '../../../../facades/knowledge/hooks'
import { knowledgeDocumentPath } from '../../../../navigation/knowledge-document-path'
import { type SidebarBranchAdapter, type SidebarMenuChildren, type SidebarMenuItem } from '../../../shared/sidebar-menu'
import { useWireframeFileRoute } from './file-route'
import { wireframePages } from './wireframe-pages'

type Params = { packageId: string; spaceId: string; documentPath?: string[]; onSelect?: () => void }

/** One page list for Documents, Project Docs, and the compact package menu. */
export const WireframeFileBranch: SidebarBranchAdapter<Params> = ({ params, children }) => {
  const { t } = useTranslation('knowledgeContent')
  const query = useKnowledgePage(params.packageId)
  const route = useWireframeFileRoute(params.packageId)
  const pages = useMemo(() => {
    try { return query.data?.latestVersion?.body
      ? wireframePages(parseDocumentPackage(query.data.latestVersion.body).files) : null }
    catch { return null }
  }, [query.data?.latestVersion?.body])
  let state: SidebarMenuChildren
  if (query.isLoading) state = { status: 'loading', label: t('wireframe.opening') }
  else if (query.isError || !pages) state = { status: 'error', message: t('wireframe.loadError'),
    retryLabel: t('wireframe.retry'), onRetry: () => { void query.refetch() } }
  else state = { status: 'ready', items: pages.map(({ path, name }): SidebarMenuItem => ({
    id: `wf-file:${params.packageId}:${path}`, kind: 'row', label: name,
    leading: { icon: 'fileText' }, data: { 'data-wireframe-file': path },
    selection: route.path === path ? 'current' : undefined,
    onSelect: () => {
      route.select(path, params.documentPath
        ? knowledgeDocumentPath(route.location.pathname, params.spaceId, params.documentPath) : undefined)
      params.onSelect?.()
    },
  })) }
  return children(state)
}
