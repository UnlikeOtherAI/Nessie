import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { packageDraftRevision } from '@nessie/schemas'
import { useKnowledgePage, type KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { knowledgeKeys } from '../../../../facades/knowledge/keys'
import { useEditDocumentPackage } from '../../../../facades/knowledge/package-hooks'
import { useLiveDraft, useShownRevision } from '../../../../facades/knowledge/live-draft'
import { useDocumentLiveLane } from '../../../../facades/knowledge/presence-lane'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { downloadAuthedPath } from '../../../../lib/uploads'
import { documentDisplayName } from '../../../../lib/document-name'
import { useRedirect } from '../../../../navigation/redirect'
import { useNavigationLayout } from '../../../../navigation/mobile-shell'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { holdNativeChromeSuspended } from '../../../../navigation/full-bleed-layers'
import { OVERLAY_LAYER } from '../../../../navigation/overlay'
import { WireframeFiles } from './WireframeFiles'
import { isBlankWireframe, wireframePageName, wireframePages } from './wireframe-pages'
import { componentPreview } from './component-preview'
import { isWireframeFullscreen, useWireframeFileRoute, wireframeFileTarget, wireframeFullscreenTarget } from './file-route'
import { useSiblingPackages } from './useSiblingPackages'
import { useLocalBack } from '../../../../navigation/LocalBackContext'
import { QueryState } from '../../../shared/QueryState'
import { PresenceStrip } from '../../../shared/presence/PresenceStrip'
import { useCollaborationPresence } from '../../../shared/presence/useCollaborationPresence'
import { usePanePresent } from '../../../shared/presence/usePanePresent'
import { KnowledgePane } from '../KnowledgePane'
import { DesignStudioFrame } from '../html/DesignStudioFrame'
import { HtmlBlankPage } from '../html/HtmlBlankPage'
import { useDesigner } from '../html/useDesigner'
import { renderWireframePackage, type RenderedWireframe } from './package-render'
import { wireframePreviewHtml } from './render'
import { useWireframeDrawing } from './wireframe-draft'
import { useWireframeIcons } from './wireframe-icons'
import { WireframeBench } from './WireframeBench'
import { WireframeStage } from './WireframeStage'
import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'
import { createWireframeSiteAgentCapabilities } from './wireframe-site-agent'

/** Nothing in the space can change how a wireframe is drawn. */
const NO_PAGES: KnowledgePageRecord[] = []

/** Share leads here as on a web page; there are no rarer actions of its own to add to its menu. */
const NO_RARE_ACTIONS: [] = []
const pageIn = (project: RenderedWireframe, path: string | undefined): string | undefined =>
  [...project.paths].find(([, file]) => file === path)?.[0]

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
  const [actionError, setActionError] = useState(false)
  const [laneStatus, setLaneStatus] = useState<'connecting' | 'live' | 'offline'>('connecting')
  const iframe = useRef<HTMLIFrameElement>(null)
  const edit = useEditDocumentPackage(page.id)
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
  const pageId = project ? pageIn(project, path) : undefined
  const live = useLiveDraft(page.id)
  const revision = query.data?.revision
  useShownRevision(live.store, revision === undefined ? null : packageDraftRevision(revision))
  /** The one page a change was about, opened once its text is saved. After a change of several the reader stays put. */
  const goTo = useRef<string | null>(null)
  const drawing = useWireframeDrawing(project?.content, live.draft, siblingRoutes, pages => {
    goTo.current = pages.length === 1 ? pages[0]! : null
  })
  // The reader is taken along to the page being written, until they open another one themselves.
  const from = useRef<{ id: string; path?: string } | null>(null)
  if (live.draft && from.current?.id !== live.draft.id) from.current = { id: live.draft.id, path }
  const icons = useWireframeIcons(drawing?.project ?? project)
  useEffect(() => {
    if (present && path && selectedPath !== path) {
      redirect(wireframeFileTarget(location, page.id, path), { state: location.state })
    }
  }, [present, path, selectedPath, location, page.id, redirect])
  useEffect(() => {
    const written = goTo.current
    if (!written || project?.content.files[written] === undefined) return
    goTo.current = null
    if (present && written !== path && path === from.current?.path) {
      redirect(wireframeFileTarget(location, page.id, written), { state: location.state })
    }
  }, [project, present, path, location, page.id, redirect])
  const filePreview = useMemo(() => {
    if (!project || !path) return { html: '', error: false }
    try {
      if (pageId) return { html: wireframePreviewHtml(project, pageId, icons), error: false }
      const preview = componentPreview(project, path)
      return { html: preview ? wireframePreviewHtml(preview.project, preview.pageId, icons) : '', error: false }
    } catch { return { html: '', error: true } }
  }, [project, pageId, path, icons])
  const html = filePreview.html
  const change = useMemo(() => {
    if (!drawing) return null
    const { mode, project, saved } = drawing
    const followed = path === from.current?.path ? drawing.path ?? path : path
    const shown = pageIn(project, followed) ?? project.defaultPage
    if (!shown) return null
    const name = wireframePageName(project.parsed.documentMap.pages.get(shown), project.paths.get(shown) ?? shown)
    try { return { html: wireframePreviewHtml(project, shown, icons), mode, name, saved } } catch { return null }
  }, [drawing, path, icons])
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
    canWrite, location: { mode: 'viewing', anchor: path ? { kind: 'file', path } : null },
    lane: 'external', laneStatus })
  useDocumentLiveLane({ clientId: presence.clientId, enabled: present, pageId: page.id,
    onClose: () => setLaneStatus('offline'),
    onOpen: () => {
      setLaneStatus('live'); presence.rejoin(); live.store.opened()
      void cache.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
    },
    onEvent: event => {
      presence.feed(event)
      if (event.event === 'package.changed') void cache.invalidateQueries({ queryKey: knowledgeKeys.page(page.id) })
      if (event.event === 'page.draft') live.store.receive(event.data)
    },
  })
  const blank = useMemo(() => project ? isBlankWireframe(project.parsed.documentMap.pages.values()) : false, [project])
  const { chat, chatControl, chatPane, pointing, reply, setPicking, studio, working } = useDesigner({
    available: canWrite, blank, draft: live.draft, kind: 'package', page, pages: NO_PAGES, path, presence,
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
  const name = change?.name ?? pages.find(entry => entry.path === path)?.name ?? path?.slice(8)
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
  const stage = <WireframeStage drawing={change} html={html} iframe={iframe} page={page}
    path={path} pointing={fullscreen ? undefined : pointing} token={token} version={query.data?.latestVersion?.id}
    blank={blank && canWrite
      ? <HtmlBlankPage onAsk={chat.shown ? undefined : () => chat.show(true)} working={working} /> : null} />
  if (showFullscreen) {
    // Portalled to the body: the shell's stacks are transformed, which would confine `fixed` to the content area.
    return <div ref={setHost} className="h-full min-h-0" data-testid="wireframe-pane">
      {createPortal(<div className="fixed inset-0 flex flex-col bg-[color:var(--main)]"
        data-testid="wireframe-fullscreen" style={{ zIndex: OVERLAY_LAYER.modal }}>
        <div className="flex items-center gap-3 border-b border-[color:var(--sep)] px-3 py-2">
          <button type="button" className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => setFullscreen(false)}>{t('wireframe.exitFullscreen')}</button>
          <span className="min-w-0 flex-1 truncate text-sm" title={path}>{name}</span>
          <PresenceStrip presence={presence} />
        </div>
        {stage}
      </div>, document.body)}
    </div>
  }
  const picking = Boolean(pointing?.picking) && !change
  return <div ref={setHost} className="h-full min-h-0" data-testid="wireframe-pane">
    <KnowledgePane title={documentDisplayName(page.title, page.kind)} screen={screen}
      hideNavigation={hideNavigation} onBack={onBack} shareDocument={page} menu={NO_RARE_ACTIONS}
      titleAside={<PresenceStrip presence={presence} />}
      actions={[
        ...(!externalFiles && compact ? [{ id: 'wireframe-files', label: t('wireframe.files'), icon: 'folder' as const,
          onSelect: () => setFilesOpen(true), priority: 0 }] : []),
        ...(html ? [{ id: 'wireframe-fullscreen', label: t('wireframe.fullscreen'), icon: 'expand' as const,
          onSelect: () => setFullscreen(true), priority: 0 }] : []),
        { id: 'wireframe-download', label: t('wireframe.download'), icon: 'download', priority: 1, onSelect: () => {
          setActionError(false)
          void downloadAuthedPath(`/api/v1/knowledge/pages/${page.id}/package/download`,
            `${documentDisplayName(page.title, page.kind)}.zip`, token).catch(() => setActionError(true))
        } },
      ]}>
      <QueryState query={query} loadingLabel={t('wireframe.opening')} errorLabel={t('wireframe.loadError')}>
        {() => <div className="flex h-full min-h-0">
          {!externalFiles ? <WireframeFiles packageId={page.id} spaceId={page.spaceId} compact={compact}
            open={filesOpen} onClose={() => setFilesOpen(false)} /> : null}
          <div className="min-w-0 flex-1">
            <DesignStudioFrame chat={chat} chatRef={chatPane} pageId={page.id} reply={reply}
              rootRef={chat.fitRef} studio={studio} testId="wireframe-studio">
              {preview?.error || filePreview.error || !project ? <p role="alert" className="p-4">{t('wireframe.invalid')}</p>
                : <WireframeBench busy={Boolean(live.draft) || edit.isPending} canWrite={canWrite} chat={chatControl}
                  error={actionError ? t('wireframe.actionError') : null} mode={project.content.settings.mode} name={name}
                  note={picking ? t('htmlWorkbench.pick.hint') : null} page={{ id: page.id, revision }} path={path}
                  picking={picking} styleBusy={edit.isPending}
                  onPoint={pointing && html && !blank ? () => setPicking(!picking) : undefined}
                  onMode={mode => {
                    setActionError(false)
                    if (revision !== undefined) edit.mutate({ revision,
                      operations: [{ type: 'set_mode', mode }] }, { onError: () => setActionError(true) })
                  }}>
                  {html || change ? stage : <pre className="min-h-0 flex-1 overflow-auto p-4 text-sm"
                    data-testid="wireframe-source">{path ? project.content.files[path] : ''}</pre>}
                </WireframeBench>}
            </DesignStudioFrame>
          </div>
        </div>}
      </QueryState>
    </KnowledgePane>
  </div>
}
