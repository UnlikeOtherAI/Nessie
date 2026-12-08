import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import type { KnowledgePageRecord } from '../../../../facades/knowledge/hooks'
import { Skeleton } from '../../../primitives/Skeleton'
import { replaceHtmlBody } from '../html-file-document'
import { usePreparedHtml } from './usePreparedHtml'

// `full` is the width of the pane the page is shown in, whatever that is.
export const HTML_PREVIEW_WIDTHS = ['full', 'phone'] as const
export type HtmlPreviewWidth = (typeof HTML_PREVIEW_WIDTHS)[number]

/** What the toolbar can ask of a page whose text is being edited in place. */
export type HtmlPreviewHandle = {
  /** The whole file with the edited text put back into its original source. */
  editedSource: () => string | null
  format: (command: 'bold' | 'italic') => void
}

type FrameProps = {
  errorLabel: string
  /**
   * Text is being edited on the page. The page becomes editable as soon as it
   * shows this text, and nothing reloads the frame under the person typing.
   * Letting go draws the page again from its source.
   */
  held: boolean
  loadingLabel: string
  /** Something on the page was typed, formatted or deleted. */
  onTextInput?: () => void
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  source: string
  testId: string
  title: string
  token: string | null
}

type StageProps = FrameProps & { interactive: boolean; width: HtmlPreviewWidth }

/**
 * The page as a person will see it, on a neutral stage at the chosen width.
 * Scripts stay off unless the preview is interactive; then the file runs
 * alone in a sealed frame that can reach neither Nessie nor the network.
 */
export const HtmlPreviewStage = forwardRef<HtmlPreviewHandle, StageProps>(
  ({ interactive, width, ...frame }, ref) => (
    <div className="html-preview-stage" data-width={width}>
      <div className="html-preview-frame" data-editing={frame.held && !interactive ? '' : undefined}>
        {interactive
          ? <PrototypeFrame html={frame.source} title={frame.title} />
          : <StaticFrame ref={ref} {...frame} />}
      </div>
    </div>
  ),
)
HtmlPreviewStage.displayName = 'HtmlPreviewStage'

const StaticFrame = forwardRef<HtmlPreviewHandle, FrameProps>(({
  errorLabel, held, loadingLabel, onTextInput, page, pages, source, testId, title, token,
}, ref) => {
  const { failed, prepared } = usePreparedHtml(source, page, pages, token, held)
  const frame = useRef<HTMLIFrameElement>(null)
  const scroll = useRef({ left: 0, top: 0 })
  const input = useRef(onTextInput)
  input.current = onTextInput
  const html = prepared?.html
  // The document the frame has finished loading, which trails `html`.
  const [loaded, setLoaded] = useState<string | null>(null)

  useEffect(() => {
    const doc = frame.current?.contentDocument
    if (!held) {
      // Typing stops at once; the page is drawn again from its source next.
      if (doc?.body?.isContentEditable) doc.body.contentEditable = 'false'
      return
    }
    if (!prepared || loaded !== prepared.html || prepared.source !== source) return
    if (!doc?.body || doc.body.isContentEditable) return
    doc.body.contentEditable = 'true'
    doc.body.spellcheck = true
    doc.body.focus()
    // The listener belongs to this document and goes when the frame reloads.
    doc.addEventListener('input', () => input.current?.())
  }, [held, loaded, prepared, source])

  // A new document reloads the frame. Remember how far the reader had
  // scrolled so an edit further down the page does not jump back to its top.
  useLayoutEffect(() => () => {
    const view = frame.current?.contentWindow
    if (view) scroll.current = { left: view.scrollX, top: view.scrollY }
  }, [html])

  useImperativeHandle(ref, () => ({
    editedSource: () => {
      const body = frame.current?.contentDocument?.body
      if (!body || !prepared) return null
      // Only the edited body becomes the next version. The head, with its
      // metadata and CSS links, and the file's own formatting stay as written.
      return replaceHtmlBody(prepared.source, prepared.restore(body.innerHTML))
    },
    format: (command) => { frame.current?.contentDocument?.execCommand(command) },
  }), [prepared])

  if (!prepared) {
    return failed
      ? <p role="alert" className="p-6 text-center text-sm text-[color:var(--danger-text)]">{errorLabel}</p>
      : <Skeleton className="p-4" label={loadingLabel} variant="detail" />
  }
  return <iframe className="h-full w-full border-0 bg-white" data-testid={testId} ref={frame}
    sandbox="allow-same-origin" srcDoc={prepared.html} title={title}
    onLoad={() => {
      frame.current?.contentWindow?.scrollTo(scroll.current.left, scroll.current.top)
      setLoaded(prepared.html)
    }} />
})
StaticFrame.displayName = 'StaticFrame'

function PrototypeFrame({ html, title }: { html: string; title: string }) {
  const shell = useRef<HTMLIFrameElement>(null)
  const port = useRef<MessagePort | null>(null)
  const latest = useRef({ html, title })
  latest.current = { html, title }
  useEffect(() => {
    port.current?.postMessage({ html, title })
  }, [html, title])
  useEffect(() => () => port.current?.close(), [])
  const connect = () => {
    port.current?.close()
    const channel = new MessageChannel()
    port.current = channel.port1
    channel.port1.onmessage = event => {
      if (event.data === 'ready') channel.port1.postMessage(latest.current)
    }
    // The shell has an opaque origin. Only the empty handshake uses a wildcard.
    shell.current?.contentWindow?.postMessage('open-html-preview', '*', [channel.port2])
  }
  return <iframe title={title} sandbox="allow-scripts" referrerPolicy="no-referrer"
    className="h-full w-full border-0 bg-white" data-testid="interactive-html-preview"
    ref={shell} onLoad={connect} src="/html-prototype-preview.html" />
}
