import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { useKnowledgePage, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../../facades/knowledge/keys'
import { useEditDocumentPackage } from '../../../../facades/knowledge/package-hooks'
import { useDocumentLiveLane } from '../../../../facades/knowledge/presence-lane'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { documentDisplayName } from '../../../../lib/document-name'
import { isNativeShell } from '../../../../lib/tenant-navigation'
import { useRedirect } from '../../../../navigation/redirect'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { holdNativeChromeSuspended } from '../../../../navigation/full-bleed-layers'
import { OVERLAY_LAYER } from '../../../../navigation/overlay'
import { WireframeFiles } from './WireframeFiles'
import { wireframePages } from './wireframe-pages'
import { componentPreview } from './component-preview'
import { isWireframeFullscreen, useWireframeFileRoute, wireframeFileTarget, wireframeFullscreenTarget } from './file-route'
import { useSiblingPackages } from './useSiblingPackages'
import { useLocalBack } from '../../../../navigation/LocalBackContext'
import { TabBar } from '../../../primitives/TabBar'
import { QueryState } from '../../../shared/QueryState'
import { WorkspaceDrawer } from '../../../shared/WorkspaceDrawer'
import { PresenceStrip } from '../../../shared/presence/PresenceStrip'
import { useCollaborationPresence } from '../../../shared/presence/useCollaborationPresence'
import { usePanePresent } from '../../../shared/presence/usePanePresent'
import { KnowledgePane } from '../KnowledgePane'
import { WireframeConversation } from './WireframeConversation'
import { renderWireframePackage, wireframePreviewHtml } from './render'
import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'
import { createWireframeSiteAgentCapabilities } from './wireframe-site-agent'

export default function WireframePane({ page, canWrite, screen, hideNavigation, onBack, filesInMenu = false }: {
  filesInMenu?: boolean; page: KnowledgePageRecord; canWrite: boolean; screen?: boolean
  hideNavigation?: boolean; onBack?: () => void
}) {
  const { t } = useTranslation('knowledgeContent')
  const { token } = useAuthSession()
  const query = useKnowledgePage(page.id)
  const cache = useQueryClient()
  const [host, setHost] = useState<HTMLElement | null>(null)
  const present = usePanePresent(host)
  const { location, path: selectedPath, select: selectFile } = useWireframeFileRoute(page.id)
  const redirect = useRedirect()
  const { routeIds: siblingRoutes, openRoute: openSiblingRoute } = useSiblingPackages(page, location)
  const open = useOpenRoute()
  const fullscreen = isWireframeFullscreen(location.search)
  const setFullscreen = useCallback((on: boolean) => {
    void open(wireframeFullscreenTarget(location, on), { replace: true, state: location.state })
  }, [location, open])
  const compact = useNavigationLayout() === 'single'
  const externalFiles = filesInMenu && !compact
  const [filesOpen, setFilesOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [actionError, setActionError] = useState(false)
  const [laneStatus, setLaneStatus] = useState<'connecting' | 'live' | 'offline'>('connecting')
  const iframe = useRef<HTMLIFrameElement>(null)
  const edit = useEditDocumentPackage(page.id)
  const canChat = canWrite && !isNativeShell()
  const body = query.data?.latestVersion?.body
  const preview = useMemo(() => {
    if (!body) return null
    try { return { project: renderWireframePackage(body, siblingRoutes), error: false } }
    catch { return { project: null, error: true } }
  }, [body, siblingRoutes])
  const project = preview?.project
  const pages = useMemo(() => project ? wireframePages(project.content.files) : [], [project])
  const path = selectedPath && project?.content.files[selectedPath] !== undefined
    ? selectedPath : project?.defaultPage ? project.paths.get(project.defaultPage) : undefined
  const pageId = [...(project?.paths ?? [])].find(([, file]) => file === path)?.[0]
  useEffect(() => {
    if (present && path && selectedPath !== path) {
      redirect(wireframeFileTarget(location, page.id, path), { state: location.state })
    }
  }, [present, path, selectedPath, location, page.id, redirect])
  const filePreview = useMemo(() => {
    if (!project || !path) return { html: '', error: false }
    try {
      if (pageId) return { html: wireframePreviewHtml(project, pageId), error: false }
      const preview = componentPreview(project, path)
      return { html: preview ? wireframePreviewHtml(preview.project, preview.pageId) : '', error: false }
    } catch { return { html: '', error: true } }
  }, [project, pageId, path])
  const html = filePreview.html
  const agentRoot = useRef<HTMLElement | null>(host)
  agentRoot.current = host
  const agentOwner = useRef({ present, canWrite, page: query.data, path, edit })
  agentOwner.current = { present, canWrite, page: query.data, path, edit }
  const agentCapabilities = useMemo(() => createWireframeSiteAgentCapabilities({
    available: () => agentOwner.current.present && agentOwner.current.page?.id === page.id
      && Boolean(agentRoot.current?.isConnected),
    canWrite: () => agentOwner.current.canWrite && !agentOwner.current.edit.isPending,
    read: () => {
      const current = agentOwner.current
      return current.page?.latestVersion?.body && current.page.revision !== undefined ? {
        revision: current.page.revision,
        body: current.page.latestVersion.body, path: current.path } : null
    },
    edit: async delta => {
      const updated = await agentOwner.current.edit.mutateAsync(delta)
      if (updated.revision === undefined) throw new Error('package_revision_missing')
      return { revision: updated.revision }
    },
  }), [page.id])
  useSiteAgentCapabilities(agentRoot,
    agentCapabilities.filter(capability => canWrite || capability.annotations?.readOnlyHint))
  const presence = useCollaborationPresence({ resourceId: present ? page.id : undefined, surface: 'wireframe',
    canWrite, location: { mode: chatOpen ? 'editing' : 'viewing', anchor: path ? { kind: 'file', path } : null },
    lane: 'external', laneStatus })
  useDocumentLiveLane({ clientId: presence.clientId, enabled: present, pageId: page.id,
    onClose: () => setLaneStatus('offline'),
    onOpen: () => {
      setLaneStatus('live'); presence.rejoin()
      void cache.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
    },
    onEvent: event => {
      presence.feed(event)
      if (event.event === 'package.changed') void cache.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
    },
  })
  const registerScrollTo = presence.registerScrollTo
  useEffect(() => registerScrollTo(location => {
    if (location.anchor?.kind !== 'file') return
    const targetPath = location.anchor.path
    if (project?.content.files[targetPath] !== undefined) selectFile(targetPath)
  }), [registerScrollTo, project, selectFile])
  useEffect(() => {
    const navigate = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow || event.data?.type !== 'wf:navigate') return
      const target = project?.routePages.get(event.data.routeId)
      const file = target ? project?.paths.get(target) : undefined
      if (file) selectFile(file)
      else if (project && typeof event.data.routeId === 'string') void openSiblingRoute(event.data.routeId)
    }
    window.addEventListener('message', navigate)
    return () => window.removeEventListener('message', navigate)
  }, [project, selectFile, openSiblingRoute])
  const showFullscreen = fullscreen && Boolean(html)
  useLocalBack({ active: showFullscreen, id: 'overlay:wireframe-fullscreen', label: t('wireframe.exitFullscreen'),
    onBack: () => setFullscreen(false), priority: 45 })
  useEffect(() => (showFullscreen ? holdNativeChromeSuspended() : undefined), [showFullscreen])
  useEffect(() => {
    if (!showFullscreen) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !event.isTrusted) return
      event.preventDefault()
      setFullscreen(false)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [showFullscreen, setFullscreen])
  useLocalBack({ active: chatOpen, id: 'overlay:wireframe-editor', label: t('wireframe.back'),
    onBack: () => setChatOpen(false), priority: 40 })
  const previewFrame = <iframe key={`${path}:${query.data?.revision ?? query.data?.latestVersion?.id}`}
    ref={iframe} title={t('wireframe.preview')} srcDoc={html} sandbox="allow-scripts"
    className="min-h-0 w-full flex-1 border-0 bg-white" data-testid="wireframe-preview" />
  if (showFullscreen) {
    // Portalled to the body: the shell's stacks are transformed, which would confine `fixed` to the content area.
    return <div ref={setHost} className="h-full min-h-0" data-testid="wireframe-pane">
      {createPortal(<div className="fixed inset-0 flex flex-col bg-[color:var(--main)]"
        data-testid="wireframe-fullscreen" style={{ zIndex: OVERLAY_LAYER.modal }}>
        <div className="flex items-center gap-3 border-b border-[color:var(--sep)] px-3 py-2">
          <button type="button" className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setFullscreen(false)}>{t('wireframe.exitFullscreen')}</button>
          <span className="min-w-0 flex-1 truncate text-sm" title={path}>
            {pages.find(entry => entry.path === path)?.name ?? path?.slice(8)}
          </span>
          <PresenceStrip presence={presence} />
        </div>
        {previewFrame}
      </div>, document.body)}
    </div>
  }
  return <div ref={setHost} className="h-full min-h-0" data-testid="wireframe-pane">
    <WorkspaceDrawer open={chatOpen && canChat} onClose={() => setChatOpen(false)} title={t('wireframe.chat')}
      drawer={chatOpen && canChat
        ? <WireframeConversation pageId={page.id} path={path} onClose={() => setChatOpen(false)} /> : null}>
      <KnowledgePane title={documentDisplayName(page.title, page.kind)} screen={screen}
        hideNavigation={hideNavigation} onBack={onBack}
        titleAside={<PresenceStrip presence={presence} />}
        actions={[
          ...(!externalFiles && compact ? [{ id: 'wireframe-files', label: t('wireframe.files'), icon: 'folder' as const,
            onSelect: () => setFilesOpen(true), priority: 0 }] : []),
          ...(html ? [{ id: 'wireframe-fullscreen', label: t('wireframe.fullscreen'), icon: 'expand' as const,
            onSelect: () => setFullscreen(true), priority: 0 }] : []),
          ...(canChat ? [{ id: 'wireframe-edit', label: t('wireframe.edit'), icon: 'message' as const,
            onSelect: () => setChatOpen(true), priority: 0 }] : []),
          { id: 'wireframe-download', label: t('wireframe.download'), icon: 'download', priority: 1, onSelect: () => {
            setActionError(false)
            void downloadAuthedPath(`/api/knowledge-base/pages/${page.id}/package/download`,
              `${documentDisplayName(page.title, page.kind)}.zip`, token).catch(() => setActionError(true))
          } },
        ]}>
        <QueryState query={query} loadingLabel={t('wireframe.opening')} errorLabel={t('wireframe.loadError')}>
          {() => <div className="flex h-full min-h-0">
            {!externalFiles ? <WireframeFiles packageId={page.id} spaceId={page.spaceId} compact={compact}
              open={filesOpen} onClose={() => setFilesOpen(false)} /> : null}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {preview?.error || filePreview.error || !project ? <p role="alert" className="p-4">{t('wireframe.invalid')}</p> : <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[color:var(--sep)] px-3 py-2">
                <span className="min-w-0 truncate text-sm" title={path}>
                  {pages.find(page => page.path === path)?.name ?? path?.slice(8)}
                </span>
                <TabBar ariaLabel={t('wireframe.style')} role="radiogroup" value={project?.content.settings.mode ?? 'card'}
                  items={(['card', 'line'] as const).map(mode => ({ value: mode, label: t(`wireframe.${mode}`),
                    disabled: !canWrite || edit.isPending, title: t('wireframe.sharedStyle') }))}
                  onChange={mode => {
                    if (query.data?.revision === undefined || !canWrite) return
                    setActionError(false)
                    edit.mutate({ revision: query.data.revision, operations: [{ type: 'set_mode', mode }] },
                      { onError: () => setActionError(true) })
                  }} />
              </div>
              {actionError ? <p role="alert" className="px-3 py-2 text-sm text-[color:var(--danger-text)]">{t('wireframe.actionError')}</p> : null}
              {html ? previewFrame
                : <pre className="min-h-0 flex-1 overflow-auto p-4 text-sm" data-testid="wireframe-source">
                  {path ? project.content.files[path] : ''}</pre>}
            </>}
            </div>
          </div>}
        </QueryState>
      </KnowledgePane>
    </WorkspaceDrawer>
  </div>
}
