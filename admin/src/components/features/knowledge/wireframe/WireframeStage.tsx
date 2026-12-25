import '../html-studio.css'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import { HtmlPageFrame, type HtmlPreviewHandle } from '../html/HtmlPageFrame'
import type { HtmlPointingState } from '../html/HtmlPointing'
import { startPreviewAt } from './render'
import { WIREFRAME_PARTS } from './wireframe-parts'

/** A wireframe draws no files of its own, so nothing in the space can change it. */
const NO_PAGES: KnowledgePageRecord[] = []

/** `leaving`: the clickable page is loading underneath, and takes over as soon as it has. */
type Cover = 'off' | 'on' | 'leaving'

/**
 * One page of a wireframe. It is clickable: its links, menus and dialogs work,
 * in a sealed frame. While the designer writes, and while the person points at
 * a part of it, a still drawing of the same page stands over it, which can be
 * changed in place and looked into. Each starts where the other left off, and so
 * does the next saved version of the page.
 */
export const WireframeStage = ({ blank, drawing = null, html, iframe, page, path, pointing, token, version }: {
  /** Stands in for a page with nothing on it. */
  blank?: ReactNode
  /** The change being written, on the page it is on. */
  drawing?: { html: string; mode: LiveDraft['mode']; saved: boolean } | null
  html: string
  iframe: RefObject<HTMLIFrameElement | null>
  page: KnowledgePageRecord
  /** The file of the page that is open. */
  path: string | undefined
  pointing?: HtmlPointingState
  token: string | null
  /** The saved version. Each starts a new preview. */
  version: string | undefined
}) => {
  const { t } = useTranslation('knowledgeContent')
  const still = useRef<HtmlPreviewHandle>(null)
  const [cover, setCover] = useState<Cover>('off')
  const [drawn, setDrawn] = useState(false)
  const [round, setRound] = useState(0)
  /** Where the reader is on the page. */
  const place = useRef({ path, top: 0 })
  const key = `${path}:${version}:${round}`
  /** Where this preview started: another one has to load to start somewhere else. */
  const start = useRef({ key: '', top: 0 })
  if (place.current.path !== path) place.current = { path, top: 0 }
  if (start.current.key !== key) start.current = { key, top: place.current.top }
  const { top } = start.current
  const wanted = Boolean(drawing) || Boolean(pointing?.picking) || Boolean(pointing?.target)
  // The still page is first drawn as it was, so what changes on it can be seen changing.
  const change = drawn ? drawing : null
  const wroteAnew = useRef(false)
  if (drawing) wroteAnew.current = drawing.mode === 'rewrite'

  useLayoutEffect(() => {
    if (wanted) return setCover('on')
    setCover((now) => now === 'on' ? 'leaving' : now)
  }, [wanted])
  useLayoutEffect(() => {
    if (cover === 'off') return setDrawn(false)
    if (cover !== 'leaving') return
    // A page that was written anew is read from its top.
    place.current = { path, top: wroteAnew.current ? 0 : still.current?.scrollTop() ?? 0 }
    wroteAnew.current = false
    setRound((now) => now + 1)
    // Only the moment of leaving counts, not what the page is by then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cover])

  useEffect(() => {
    const scrolled = (event: MessageEvent) => {
      if (event.source !== iframe.current?.contentWindow || event.data?.type !== 'wf:scroll') return
      if (typeof event.data.top === 'number') place.current.top = event.data.top
    }
    window.addEventListener('message', scrolled)
    return () => window.removeEventListener('message', scrolled)
  }, [iframe])

  const clickable = useMemo(() => startPreviewAt(html, top), [html, top])
  return <div className="html-preview-stage" data-width="full">
    <div className="html-preview-frame">
      <iframe key={key} ref={iframe} title={t('wireframe.preview')} srcDoc={clickable} sandbox="allow-scripts"
        className="h-full w-full border-0 bg-white" data-testid="wireframe-preview" onLoad={() => {
          setCover((now) => now === 'leaving' ? 'off' : now)
        }} />
      {cover === 'off' ? null : <div className="wireframe-still" data-drawn={drawn ? '' : undefined}>
        <HtmlPageFrame errorLabel={t('wireframe.invalid')} held={false} loadingLabel={t('wireframe.opening')}
          onDrawn={() => setDrawn(true)} page={page} pages={NO_PAGES}
          pointing={pointing && { ...pointing, parts: WIREFRAME_PARTS }} ref={still} source={change?.html ?? html}
          startAt={place.current.top} testId="wireframe-drawing"
          title={t('wireframe.preview')} token={token} writing={change && !change.saved ? change.mode : null} />
      </div>}
      {blank && !drawing ? <div className="html-blank">{blank}</div> : null}
    </div>
  </div>
}
