import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { refreshKnowledgeDirectory } from '../../../facades/knowledge/directory-realtime'
import { useLiveDraft, useShownRevision, type LiveDraft, type LiveDraftStore } from '../../../facades/knowledge/live-draft'
import { useDocumentLiveLane } from '../../../facades/knowledge/presence-lane'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { QueryState } from '../../shared/QueryState'
import { useCollaborationPresence, type CollaborationPresence } from '../../shared/presence/useCollaborationPresence'
import { usePanePresent } from '../../shared/presence/usePanePresent'
import type { DesignChatControl } from './html/DesignChatToggle'
import { DesignStudioFrame } from './html/DesignStudioFrame'
import { HtmlWorkbench } from './html/HtmlWorkbench'
import { isBlankPage } from './html/html-morph'
import type { HtmlPointingState } from './html/HtmlPointing'
import { adoptHtmlVersion, emptyHtmlSession, fileRevisionKey, ownHtmlVersion } from './html/html-session'
import { useDesigner } from './html/useDesigner'
import type { SaveHtml } from './html/useHtmlAutosave'

const MAX_HTML_BYTES = 8 * 1024 * 1024

type Props = {
  /** The person may ask the designer to edit this file: a writer, in a browser. */
  agent?: boolean
  canWrite: boolean
  downloadPath: string
  onClosePreview: () => void
  onPreviewReadyChange?: (ready: boolean) => void
  /** A link on the page leads to another file here. */
  onOpenFile: (file: KnowledgePageRecord) => void
  /** One autosave of the file; `seal` ends the sitting. Resolves to the version written. */
  onSave?: SaveHtml
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  previewOpen: boolean
  token: string | null
}

/**
 * An HTML file as a place to work on it: the designer's chat on the left and
 * the page, its code or both on the right. The chat belongs to the file, not
 * to one version of it, so it stays as it is while versions come and go.
 *
 * Everybody in the file is on its live lane: a version anybody saves, the
 * designer included, arrives in place, and the presence strip says who is
 * here and who is changing the file (docs/standards/collaboration-presence.md).
 */
export const HtmlFileViewer = (props: Props) => {
  const [interactive, setInteractive] = useState(false)
  const [editing, setEditing] = useState(false)
  const cache = useQueryClient()
  const api = useApiClient()
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const present = usePanePresent(host)
  const { page } = props
  const refresh = useCallback(() => { void refreshKnowledgeDirectory(cache, api, {
    kind: 'knowledge-page', id: page.id, spaceId: page.spaceId,
  }).catch(() => undefined) }, [api, cache, page.id, page.spaceId])
  const [laneStatus, setLaneStatus] = useState<'connecting' | 'live' | 'offline'>('connecting')
  const lane = (present || props.previewOpen) && !page.publishedReadOnly
  const presence = useCollaborationPresence({
    canWrite: props.canWrite, lane: 'external', laneStatus,
    location: { anchor: null, mode: editing ? 'editing' : 'viewing' },
    resourceId: lane ? page.id : undefined, surface: 'document',
  })
  const live = useLiveDraft(page.id)
  useDocumentLiveLane({
    clientId: presence.clientId, enabled: lane, pageId: page.id,
    onClose: () => setLaneStatus('offline'),
    onOpen: () => { setLaneStatus('live'); presence.rejoin(); refresh(); live.store.opened() },
    onEvent: event => {
      presence.feed(event)
      if (event.event === 'file.changed') refresh()
      if (event.event === 'page.draft') live.store.receive(event.data)
    },
  })

  const [blank, setBlank] = useState(false)
  const { chat, chatControl, chatPane, pointing, reply, setPicking, studio, working } = useDesigner({
    available: Boolean(props.agent), blank, draft: live.draft, kind: 'html', page, pages: props.pages, presence,
  })
  const { fitRef } = chat

  // The designer reads the saved file, so what was just typed goes out as the person turns to ask.
  const flush = useRef<(() => void) | null>(null)
  const saveBeforeAsking = (event: FocusEvent<HTMLElement>) => {
    if (event.target.matches('textarea, input, [contenteditable="true"], [role="textbox"]')) flush.current?.()
  }
  const setRoot = useCallback((element: HTMLDivElement | null) => { setHost(element); fitRef(element) }, [fitRef])

  return <DesignStudioFrame chat={chat} chatRef={chatPane} onChatFocus={saveBeforeAsking}
    pageId={page.id} reply={reply} rootRef={setRoot} studio={studio} testId="html-studio">
    <HtmlFileSession {...props} interactive={interactive} live={live} onConflict={refresh} onEditingChange={setEditing}
      chat={chatControl}
      flushHandle={flush} onBlankChange={setBlank} onInteractiveChange={setInteractive}
      onPickingChange={setPicking} pointing={pointing} presence={lane ? presence : undefined} working={working} />
  </DesignStudioFrame>
}

type SessionProps = Props & {
  chat?: DesignChatControl
  flushHandle: { current: (() => void) | null }
  interactive: boolean
  live: { draft: LiveDraft | null; store: LiveDraftStore }
  /** Whether the saved file has nothing on its page. */
  onBlankChange: (blank: boolean) => void
  onConflict: () => void
  onEditingChange: (editing: boolean) => void
  onInteractiveChange: (interactive: boolean) => void
  onPickingChange: (picking: boolean) => void
  pointing?: HtmlPointingState
  presence?: CollaborationPresence
  /** The designer is on this page's next change. */
  working: boolean
}

/**
 * The file while it is open. It shows one version's text and moves to the next
 * the moment that has arrived: the page and the code change in place, with no
 * reload, and what the person was typing goes on top (`html-session.ts`).
 */
function HtmlFileSession({ downloadPath, live, onBlankChange, onPreviewReadyChange, ...props }: SessionProps) {
  const [session, setSession] = useState(emptyHtmlSession)
  const [attempt, setAttempt] = useState(0)
  const head = props.page.latestVersion

  const { passed, shown } = session
  const ready = shown !== null
  useEffect(() => {
    if (!ready) return
    onPreviewReadyChange?.(true)
    return () => onPreviewReadyChange?.(false)
  }, [ready, onPreviewReadyChange])
  useShownRevision(live.store, shown && fileRevisionKey(shown))
  const text = shown?.text ?? null
  const blank = useMemo(() => text !== null
    && isBlankPage(new DOMParser().parseFromString(text, 'text/html').body), [text])
  useEffect(() => { onBlankChange(blank) }, [blank, onBlankChange])
  // A version this viewer saved itself, or has moved past, has nothing to download.
  const needed = head && (!shown || fileRevisionKey(head) !== fileRevisionKey(shown))
    && !passed.has(fileRevisionKey(head))
  return <>
    {needed ? <HtmlVersionLoader key={`${downloadPath}:${attempt}`} path={downloadPath} token={props.token}
      initial={!shown} onRetry={() => setAttempt((value) => value + 1)}
      onText={(text) => {
        setSession((now) => adoptHtmlVersion(now, {
          id: head.id, versionNumber: head.versionNumber, draftRevision: head.draftRevision, text,
        }))
      }} /> : null}
    {shown ? <HtmlWorkbench {...props} blank={blank} version={shown} writing={live.draft}
      onSaved={(version, text) => setSession((now) => ownHtmlVersion(now, { ...version, text }))} />
      : !head ? <HtmlUnavailable /> : null}
  </>
}

function HtmlUnavailable() {
  const { t } = useTranslation('knowledgeContent')
  return <p className="py-12 text-center text-sm text-[color:var(--danger-text)]" role="alert">{t('htmlLoadError')}</p>
}

/** Downloads one version's text. Keyed by its path, so what it reports is always that version's. */
function HtmlVersionLoader({ initial, onRetry, onText, path, token }: {
  initial: boolean; onRetry: () => void; onText: (text: string) => void; path: string; token: string | null
}) {
  const { t } = useTranslation('knowledgeContent')
  const source = useAuthedTextFromPath(path, token, MAX_HTML_BYTES)
  const receive = useRef(onText)
  receive.current = onText
  useEffect(() => {
    if (source.text !== null && !source.truncated) receive.current(source.text)
  }, [source])
  // New versions load behind the open editor. Only the first read owns the pane.
  if (!initial) return null
  if (source.truncated) return <HtmlUnavailable />
  return <QueryState className="p-4" loadingVariant="detail"
    errorLabel={t('htmlLoadError')} loadingLabel={t('loadingPreview')}
    query={{ isError: source.error, isLoading: source.loading, refetch: onRetry }}>
    {() => null}
  </QueryState>
}
