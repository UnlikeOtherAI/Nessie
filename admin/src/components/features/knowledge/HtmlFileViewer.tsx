import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { refreshKnowledgeDirectory } from '../../../facades/knowledge/directory-realtime'
import { useDocumentLiveLane } from '../../../facades/knowledge/presence-lane'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { Skeleton } from '../../primitives/Skeleton'
import { usePanePresent } from '../../shared/presence/usePanePresent'
import { HtmlWorkbench, type SavedHtmlVersion } from './html/HtmlWorkbench'

const MAX_HTML_BYTES = 8 * 1024 * 1024

type Props = {
  canWrite: boolean
  downloadPath: string
  /** Whether the person has unsaved edits, for a surface beside the file that needs to know. */
  onBusyChange?: (busy: boolean) => void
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
 * The versions this viewer saved itself. Its editor already holds that text,
 * so those versions arriving in the listing must not reload it: a save keeps
 * the cursor, the scroll position and the undo history where they were.
 */
type OwnSaves = { known: ReadonlySet<string>; latest: SavedHtmlVersion; sessionPath: string; text: string }

export const HtmlFileViewer = (props: Props) => {
  const [interactive, setInteractive] = useState(false)
  const [editBase, setEditBase] = useState<Base | null>(null)
  const [own, setOwn] = useState<OwnSaves | null>(null)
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

  // Unsaved work keeps the version it started from: another writer's save
  // waits in the listing until the draft is saved or discarded.
  const latest = useRef(props)
  latest.current = props
  const holdVersion = useCallback((busy: boolean) => {
    const { downloadPath, page, pages } = latest.current
    setEditBase(busy ? { downloadPath, page, pages } : null)
    latest.current.onBusyChange?.(busy)
  }, [])
  const current = editBase ? { ...props, ...editBase } : props
  const versionId = current.page.latestVersion?.id
  const kept = own && versionId && own.known.has(versionId) ? own : null
  const sessionPath = kept?.sessionPath ?? current.downloadPath

  return <div className="h-full min-h-0" ref={setHost}>
    <HtmlFileSession key={sessionPath} {...current} downloadPath={sessionPath}
      interactive={interactive} onBusyChange={holdVersion} onInteractiveChange={setInteractive}
      onSaved={(latest, text) => setOwn({
        known: new Set([...(kept?.known ?? (versionId ? [versionId] : [])), latest.id]),
        latest, sessionPath, text,
      })}
      saved={kept} />
  </div>
}

type SessionProps = Props & {
  interactive: boolean
  onBusyChange: (busy: boolean) => void
  onInteractiveChange: (interactive: boolean) => void
  onSaved: (version: SavedHtmlVersion, html: string) => void
  saved: OwnSaves | null
}

/** One opening of the file: the version it loaded, then whatever it saves. */
function HtmlFileSession({ downloadPath, saved, ...props }: SessionProps) {
  const { t } = useTranslation('knowledgeContent')
  const source = useAuthedTextFromPath(downloadPath, props.token, MAX_HTML_BYTES)
  // A version's bytes never change. Once they are here the workbench keeps
  // them, so a later reread (a renewed sign-in) cannot unmount unsaved work.
  const [loaded, setLoaded] = useState<string | null>(null)
  if (loaded === null && source.text !== null && !source.truncated) setLoaded(source.text)

  if (loaded === null) {
    return source.loading
      ? <Skeleton className="p-4" label={t('loadingPreview')} variant="detail" />
      : <p className="py-12 text-center text-sm text-[color:var(--danger-text)]" role="alert">{t('htmlLoadError')}</p>
  }
  const version = saved?.latest ?? props.page.latestVersion
  return <HtmlWorkbench {...props} baseline={saved?.text ?? loaded}
    baseVersionId={version?.id} baseVersionNumber={version?.versionNumber} />
}
