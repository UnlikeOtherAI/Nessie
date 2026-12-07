import { useQueryClient } from '@tanstack/react-query'
import { Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type FocusEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { refreshKnowledgeDirectory } from '../../../facades/knowledge/directory-realtime'
import { useDocumentLiveLane } from '../../../facades/knowledge/presence-lane'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import { readStored, writeStored } from '../../../lib/draft-storage'
import { useLocalBack } from '../../../navigation/LocalBackContext'
import { useOptionalColumnFit } from '../../../navigation/useOptionalColumnFit'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Icon } from '../../primitives/icons'
import { Skeleton } from '../../primitives/Skeleton'
import { ColumnEdgeResizer } from '../../shared/ColumnEdgeResizer'
import { usePanePresent } from '../../shared/presence/usePanePresent'
import { HtmlWorkbench, type SavedHtmlVersion } from './html/HtmlWorkbench'
import { adoptHtmlVersion, emptyHtmlSession, ownHtmlVersion, type HtmlVersionText } from './html/html-session'

const MAX_HTML_BYTES = 8 * 1024 * 1024
/** The chat stands beside the file only where both stay usable; narrower, it covers the file. */
const CHAT_BESIDE_MIN_WIDTH = 800
const CHAT_BESIDE_KEY = 'nessie.htmlFileChat'
// The file is what the pane is for: the chat starts slim, and can be dragged between these.
const CHAT_WIDTH_KEY = 'nessie.htmlFileChatWidth'
const CHAT_WIDTH = 336
const CHAT_MIN_WIDTH = 280
const CHAT_MAX_WIDTH = 560

// The conversation brings the whole channel workspace with it, so it loads with the first chat shown.
const DesignConversation = lazyDoorway(() => import('./DesignConversation').then((module) => module.DesignConversation))

type Props = {
  /** The person may ask the designer to edit this file: a writer, in a browser. */
  agent?: boolean
  canWrite: boolean
  downloadPath: string
  onClosePreview: () => void
  /** Saves the text as the file's next version and resolves to that version. */
  onSave?: (html: string, baseVersionId: string) => Promise<SavedHtmlVersion>
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  previewOpen: boolean
  token: string | null
}

type Base = Pick<Props, 'downloadPath' | 'page' | 'pages'>

/**
 * An HTML file as a place to work on it: the designer's chat on the left and
 * the page, its code or both on the right. The chat belongs to the file, not
 * to one version of it, so it stays as it is while versions come and go.
 */
export const HtmlFileViewer = (props: Props) => {
  const { t } = useTranslation('knowledgeContent')
  const [interactive, setInteractive] = useState(false)
  const [editBase, setEditBase] = useState<Base | null>(null)
  const [busy, setBusy] = useState(false)
  const cache = useQueryClient()
  const api = useApiClient()
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const present = usePanePresent(host)
  const [clientId] = useState(() => crypto.randomUUID())
  const refresh = () => { void refreshKnowledgeDirectory(cache, api, {
    kind: 'knowledge-page', id: props.page.id, spaceId: props.page.spaceId,
  }).catch(() => undefined) }
  useDocumentLiveLane({
    clientId, enabled: (present || props.previewOpen) && !props.page.publishedReadOnly,
    pageId: props.page.id, onOpen: refresh, onClose: () => {},
    onEvent: event => { if (event.event === 'file.changed') refresh() },
  })

  // Unsaved work keeps the listing it started from as well as its version.
  const latest = useRef(props)
  latest.current = props
  const holdVersion = useCallback((held: boolean) => {
    const { downloadPath, page, pages } = latest.current
    setEditBase(held ? { downloadPath, page, pages } : null)
    setBusy(held)
  }, [])
  const current = editBase ? { ...props, ...editBase } : props

  // Beside the file the chat is there unless the person put it away, and that choice is
  // remembered. Where it would cover the file it opens only when asked for.
  const { fits, ref: fitRef, width: paneWidth } = useOptionalColumnFit(CHAT_BESIDE_MIN_WIDTH)
  const beside = fits === true
  const [besideChoice, setBesideChoice] = useState(() => readStored(CHAT_BESIDE_KEY) !== false)
  const [coverOpen, setCoverOpen] = useState(false)
  const [chosenWidth, setChosenWidth] = useState(() => {
    const stored = readStored(CHAT_WIDTH_KEY)
    return typeof stored === 'number' ? stored : CHAT_WIDTH
  })
  // Never more than 45% of the pane, however wide the person once made it.
  const chatMax = Math.max(CHAT_MIN_WIDTH, Math.min(CHAT_MAX_WIDTH, Math.floor((paneWidth ?? 0) * 0.45)))
  const chatWidth = Math.min(chatMax, Math.max(CHAT_MIN_WIDTH, chosenWidth))
  const chatShown = Boolean(props.agent) && fits !== null && (beside ? besideChoice : coverOpen)
  const showChat = (shown: boolean) => {
    if (!beside) return setCoverOpen(shown)
    setBesideChoice(shown)
    writeStored(CHAT_BESIDE_KEY, shown)
  }
  useLocalBack({ active: chatShown && !beside, id: 'overlay:html-agent', label: t('htmlWorkbench.agent.back'),
    onBack: () => setCoverOpen(false), priority: 40 })
  // The designer starts from the saved file, so work in progress is saved as the person turns to ask.
  const save = useRef<(() => Promise<void>) | null>(null)
  const saveBeforeAsking = (event: FocusEvent<HTMLElement>) => {
    if (event.target.matches('textarea, input, [contenteditable="true"], [role="textbox"]')) void save.current?.()
  }
  const setRoot = useCallback((element: HTMLDivElement | null) => { setHost(element); fitRef(element) }, [fitRef])

  return <div className="html-studio" data-chat={chatShown ? (beside ? 'beside' : 'cover') : 'off'}
    data-testid="html-studio" ref={setRoot}>
    {chatShown ? <aside aria-label={t('htmlWorkbench.agent.chat')} className="html-studio-chat"
      onFocusCapture={saveBeforeAsking}
      style={beside ? { '--html-chat-width': `${chatWidth}px` } as CSSProperties : undefined}>
      <div className="html-studio-chat-body">
        {beside ? null : <div className="html-studio-chat-top">
          <span>{t('htmlWorkbench.agent.chat')}</span>
          <button type="button" className="admin-button admin-button-secondary admin-button-compact"
            aria-label={t('htmlWorkbench.agent.back')} title={t('htmlWorkbench.agent.back')}
            onClick={() => showChat(false)}>
            <Icon name="x" size="sm" />
          </button>
        </div>}
        {busy ? <p className="html-studio-notice" data-testid="design-conversation-notice" role="status">
          {t('htmlWorkbench.agent.unsaved')}
        </p> : null}
        <Suspense fallback={<Skeleton className="p-4" label={t('wireframe.openingChat')} variant="feed" />}>
          <DesignConversation html pageId={props.page.id} onClose={() => showChat(false)} />
        </Suspense>
      </div>
      {beside ? <ColumnEdgeResizer edge="end" label={t('htmlWorkbench.agent.resize')} max={chatMax}
        min={CHAT_MIN_WIDTH} width={chatWidth} onResize={(next, commit) => {
          setChosenWidth(next)
          if (commit) writeStored(CHAT_WIDTH_KEY, next)
        }} /> : null}
    </aside> : null}
    <div className="html-studio-main">
      <HtmlFileSession {...current} interactive={interactive} onBusyChange={holdVersion}
        chat={props.agent ? { shown: chatShown, onToggle: () => showChat(!chatShown) } : undefined}
        onInteractiveChange={setInteractive} saveHandle={save} />
    </div>
  </div>
}

type SessionProps = Props & {
  chat?: { shown: boolean; onToggle: () => void }
  interactive: boolean
  onBusyChange: (busy: boolean) => void
  onInteractiveChange: (interactive: boolean) => void
  saveHandle: { current: (() => Promise<void>) | null }
}

/**
 * The file while it is open. It shows one version's text and moves to the next
 * when that has arrived: the page and the code change in place, with no
 * reload, and never under unsaved work (`html-session.ts`).
 */
function HtmlFileSession({ downloadPath, onBusyChange, ...props }: SessionProps) {
  const { t } = useTranslation('knowledgeContent')
  const [session, setSession] = useState(emptyHtmlSession)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)
  const head = props.page.latestVersion
  const arrive = useCallback((arrived: HtmlVersionText) => {
    setFailed(false)
    setSession((now) => adoptHtmlVersion(now, arrived, busy.current))
  }, [])
  // A version that arrived under unsaved work is taken up when that work is saved or discarded.
  const waiting = useRef<HtmlVersionText | null>(null)
  const report = useCallback((next: boolean) => {
    busy.current = next
    onBusyChange(next)
    const held = waiting.current
    if (!next && held) setSession((now) => adoptHtmlVersion(now, held, false))
  }, [onBusyChange])

  const { shown } = session
  return <>
    {head ? <HtmlVersionLoader key={downloadPath} path={downloadPath} token={props.token}
      onFailed={() => setFailed(true)}
      onText={(text) => {
        const arrived = { id: head.id, versionNumber: head.versionNumber, text }
        waiting.current = arrived
        arrive(arrived)
      }} /> : null}
    {shown ? <HtmlWorkbench {...props} baseline={shown.text} baseVersionId={shown.id}
      baseVersionNumber={shown.versionNumber} onBusyChange={report}
      onSaved={(version, text) => setSession((now) => ownHtmlVersion(now, { ...version, text }))} />
      : failed || !head
        ? <p className="py-12 text-center text-sm text-[color:var(--danger-text)]" role="alert">{t('htmlLoadError')}</p>
        : <Skeleton className="p-4" label={t('loadingPreview')} variant="detail" />}
  </>
}

/** Downloads one version's text. Keyed by its path, so what it reports is always that version's. */
function HtmlVersionLoader({ onFailed, onText, path, token }: {
  onFailed: () => void; onText: (text: string) => void; path: string; token: string | null
}) {
  const source = useAuthedTextFromPath(path, token, MAX_HTML_BYTES)
  const handlers = useRef({ onFailed, onText })
  handlers.current = { onFailed, onText }
  useEffect(() => {
    if (source.text !== null && !source.truncated) handlers.current.onText(source.text)
    else if (!source.loading) handlers.current.onFailed()
  }, [source])
  return null
}
