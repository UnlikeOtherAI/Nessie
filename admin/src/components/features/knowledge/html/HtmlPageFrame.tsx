import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import type { LiveDraft } from '../../../../facades/knowledge/live-draft'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { useReducedMotion } from '../../../../navigation/reduced-motion'
import { Skeleton } from '../../../primitives/Skeleton'
import { HTML_PREVIEW_SHELL, linkedTo, replaceHtmlBody, type PreparedHtml } from '../html-file-document'
import {
  createPageFollower, markChanged, revealWritten, writtenLast, type PageFollower,
} from './html-follow'
import { followPageLink, hiddenPageOf } from './html-links'
import { hasVisibleContent, headingBefore, morphDocument } from './html-morph'
import { HtmlPointing, type HtmlPointingState } from './HtmlPointing'
import { usePreparedHtml } from './usePreparedHtml'

/** What the toolbar can ask of a page whose text is being edited in place. */
export type HtmlPreviewHandle = {
  /** The whole file with the edited text put back into its original source. */
  editedSource: () => string | null
  format: (command: 'bold' | 'italic') => void
  /** How far down the page the reader is. */
  scrollTop: () => number
}

export type HtmlPageFrameProps = {
  /** What stands in for a page that has nothing on it yet. */
  blank?: ReactNode
  errorLabel: string
  /**
   * Text is being edited on the page. The page becomes editable as soon as it
   * shows this text, and nothing changes it under the person typing. Letting
   * go draws the page again from its source.
   */
  held: boolean
  loadingLabel: string
  /** The page is on the screen for the first time. */
  onDrawn?: () => void
  /** A link on the page that leads off it was pressed. */
  onLink?: (href: string) => void
  /** Something on the page was typed, formatted or deleted. */
  onTextInput?: () => void
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  /** Choosing parts of the page to talk about, where the person can do that. */
  pointing?: HtmlPointingState
  source: string
  /** How far down the page starts, where it takes the place of another view of itself. */
  startAt?: number
  testId: string
  title: string
  token: string | null
  /** `source` is a draft being written now: follow it, and show what changes. */
  writing?: LiveDraft['mode'] | null
}

/**
 * The page without its scripts. The frame loads once, empty; from then on each
 * text is drawn by changing only what differs on the page (`html-morph.ts`),
 * so nothing blinks or jumps while it is being written or edited.
 */
export const HtmlPageFrame = forwardRef<HtmlPreviewHandle, HtmlPageFrameProps>(({
  blank, errorLabel, held, loadingLabel, onDrawn, onLink, onTextInput, page, pages, pointing, source, startAt = 0,
  testId, title, token, writing = null,
}, ref) => {
  const { t } = useTranslation('knowledgeContent')
  const calm = useReducedMotion()
  const { failed, prepared } = usePreparedHtml(source, page, pages, token, held, writing !== null)
  const frame = useRef<HTMLIFrameElement>(null)
  const input = useRef(onTextInput)
  input.current = onTextInput
  const linked = useRef(onLink)
  linked.current = onLink
  // Counts the frame's loads: a frame that was moved starts again from the empty page.
  const [loads, setLoads] = useState(0)
  const [drawn, setDrawn] = useState<PreparedHtml | null>(null)
  const [empty, setEmpty] = useState(false)
  const [following, setFollowing] = useState(true)
  const [heading, setHeading] = useState<string | null>(null)
  const follower = useRef<PageFollower | null>(null)
  const known = useRef(new WeakSet<Element>())
  const start = useRef(startAt)
  const wasWriting = useRef<LiveDraft['mode'] | null>(null)

  const draw = useCallback((next: PreparedHtml) => {
    const doc = frame.current?.contentDocument
    if (!doc?.body) return
    // Styles come before the first words. Until then the page stays as it was.
    const visible = hasVisibleContent(next.document.body)
    if (writing === 'rewrite' && !visible) return setEmpty((now) => now || !hasVisibleContent(doc.body))
    setEmpty(!visible)
    const touched = morphDocument(doc, next.document)
    if (start.current) doc.defaultView?.scrollTo({ top: start.current, behavior: 'instant' })
    start.current = 0
    setDrawn(next)
    const last = writtenLast(touched)
    if (!writing || !last) return
    // A page of several shows one at a time: turn to the one being written.
    const page = hiddenPageOf(last)
    if (page) follower.current?.turnTo(page)
    if (writing === 'edit') markChanged(touched, getComputedStyle(frame.current!).getPropertyValue('--accent'), calm)
    else revealWritten(touched, known.current, calm)
    follower.current?.to(last, writing === 'edit' ? 'middle' : 'end')
    setHeading((now) => headingBefore(last) ?? now)
  }, [calm, writing])

  // The frame never leaves the page. WebKit does not report presses in a page without scripts: there the
  // browser still follows a link to a part of the page, and every other link has no address it can follow.
  useEffect(() => {
    const doc = frame.current?.contentDocument
    if (loads === 0 || !doc) return undefined
    const press = (event: MouseEvent) => {
      const link = (event.target as Element).closest('a[href], area[href]')
      if (!link) return
      event.preventDefault()
      if (doc.body.isContentEditable || !doc.defaultView) return
      followPageLink(doc.defaultView, linkedTo(link), (href) => linked.current?.(href))
    }
    doc.addEventListener('click', press)
    return () => doc.removeEventListener('click', press)
  }, [loads])

  useLayoutEffect(() => {
    if (loads === 0 || !prepared || (held && drawn === prepared)) return
    const body = frame.current?.contentDocument?.body
    if (!held && body) {
      body.removeAttribute('contenteditable')
      body.removeAttribute('spellcheck')
    }
    draw(prepared)
    // `drawn` is what this effect writes: it draws again for a new text, a new frame, or typing that ended.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draw, held, loads, prepared])

  // One follower per draft. It starts out following, and goes back to the top once a new page is written.
  useEffect(() => {
    const view = frame.current?.contentWindow
    if (!view) return
    if (writing && !wasWriting.current) {
      follower.current?.stop()
      follower.current = createPageFollower(view, setFollowing)
      known.current = new WeakSet()
      setFollowing(true)
      setHeading(null)
    }
    if (!writing && wasWriting.current === 'rewrite') follower.current?.toTop()
    wasWriting.current = writing
  }, [writing, loads])
  useEffect(() => () => follower.current?.stop(), [])

  const shown = drawn !== null
  const onShown = useRef(onDrawn)
  onShown.current = onDrawn
  useEffect(() => { if (shown) onShown.current?.() }, [shown])

  useEffect(() => {
    const doc = frame.current?.contentDocument
    const ready = drawn?.complete && drawn.source === source
    if (!held || !doc?.body || !ready || doc.body.isContentEditable) return undefined
    doc.body.contentEditable = 'true'
    doc.body.spellcheck = true
    doc.body.focus()
    // An `input` event would not reach us from WebKit; what it changed does.
    const typed = new MutationObserver(() => input.current?.())
    typed.observe(doc.body, { characterData: true, childList: true, subtree: true })
    return () => typed.disconnect()
  }, [drawn, held, source])

  useImperativeHandle(ref, () => ({
    editedSource: () => {
      const body = frame.current?.contentDocument?.body
      if (!body || !drawn) return null
      // Only the edited body becomes the next version. The head, with its
      // metadata and CSS links, and the file's own formatting stay as written.
      return replaceHtmlBody(drawn.source, drawn.restore(body.innerHTML))
    },
    format: (command) => { frame.current?.contentDocument?.execCommand(command) },
    scrollTop: () => frame.current?.contentWindow?.scrollY ?? 0,
  }), [drawn])

  if (!prepared) {
    return failed
      ? <p role="alert" className="p-6 text-center text-sm text-[color:var(--danger-text)]">{errorLabel}</p>
      : <Skeleton className="p-4" label={loadingLabel} variant="detail" />
  }
  return <>
    <iframe className="h-full w-full border-0 bg-white" data-testid={testId} ref={frame}
      sandbox="allow-same-origin" srcDoc={HTML_PREVIEW_SHELL} title={title}
      onLoad={() => setLoads((count) => count + 1)} />
    {empty && !held && blank ? <div className="html-blank">{blank}</div> : null}
    {pointing && drawn
      ? <HtmlPointing frame={() => frame.current} pointing={pointing} written={drawn.restore} /> : null}
    {writing ? <div className="html-writing" data-testid="html-writing">
      <span className="html-writing-dot" aria-hidden="true" />
      <span className="html-writing-label" role="status">
        {heading ? t('htmlWorkbench.live.writing', { heading }) : t('htmlWorkbench.live.starting')}
      </span>
      {following ? null : <button type="button" className="admin-button admin-button-secondary admin-button-compact"
        onClick={() => follower.current?.resume()}>{t('htmlWorkbench.live.follow')}</button>}
    </div> : null}
  </>
})
HtmlPageFrame.displayName = 'HtmlPageFrame'
