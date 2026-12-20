import { reportAdminFault } from '../../lib/error-reporting-client'
import { isReactNativeWebView } from '../../lib/native-shell'
import { SkeletonBlock } from '../primitives/Skeleton'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'

type PdfState = { document: PDFDocumentProxy | null; error: boolean; loading: boolean }

/** Fit-to-width scale for a page's base viewport inside `width` px of room. */
const fitScale = (baseWidth: number, width: number): number => Math.min(2, Math.max(1, width - 24) / baseWidth)

/**
 * One page of the document, drawn only while it is near the viewport. The
 * wrapper takes the page's size as soon as its dimensions are known, so the
 * scroll height is right before a single pixel is painted and a reader can
 * drag the bar to page 40 of a long document without the pages above it
 * shifting under them.
 */
const PdfPage = ({ document, onError, onBaseWidth, pageNumber, publicRead, scroller, title, width, zoom }: {
  document: PDFDocumentProxy
  onError: () => void
  onBaseWidth?: (value: number) => void
  pageNumber: number
  publicRead: boolean
  scroller: HTMLDivElement | null
  title: string
  width: number
  zoom: number | null
}) => {
  const { t } = useTranslation('common')
  const { t: documentsT } = useTranslation('knowledgeContent')
  const frameRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [page, setPage] = useState<PDFPageProxy | null>(null)
  const [near, setNear] = useState(pageNumber <= 2)
  const [failed, setFailed] = useState(false)
  const fail = useCallback(() => {
    if (publicRead) setFailed(true)
    else onError()
  }, [onError, publicRead])

  useEffect(() => {
    let cancelled = false
    void document.getPage(pageNumber)
      .then((loaded) => {
        if (cancelled) return
        setPage(loaded)
        onBaseWidth?.(loaded.getViewport({ scale: 1 }).width)
      })
      .catch(() => { if (!cancelled) fail() })
    return () => { cancelled = true }
  }, [document, fail, onBaseWidth, pageNumber])

  useEffect(() => {
    const frame = frameRef.current
    if (!frame || !scroller) return
    const observer = new IntersectionObserver(
      (entries) => setNear(entries.some((entry) => entry.isIntersecting)),
      { root: scroller, rootMargin: isReactNativeWebView() ? '50% 0px' : '75% 0px' },
    )
    observer.observe(frame)
    return () => observer.disconnect()
  }, [scroller])

  const base = page?.getViewport({ scale: 1 })
  const scale = zoom ?? (base && width > 0 ? fitScale(base.width, width) : 1)
  const size = base ? { height: base.height * scale, width: base.width * scale } : null

  useEffect(() => {
    const canvas = canvasRef.current
    if (!page || !canvas || width <= 0 || !near) return
    const content = publicRead ? null : readTeamContentContext()
    let cancelled = false
    let task: RenderTask | null = null
    void (async () => {
      try {
        const viewport = page.getViewport({ scale })
        // Keep normal pages sharp and bound bitmap allocation on oversized
        // pages and at high zoom. CSS dimensions and scroll positions stay exact.
        const maxPixels = (isReactNativeWebView() ? 4 : 8) * 1024 * 1024
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2,
          Math.sqrt(maxPixels / (viewport.width * viewport.height)))
        canvas.width = Math.ceil(viewport.width * pixelRatio)
        canvas.height = Math.ceil(viewport.height * pixelRatio)
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Canvas unavailable')
        task = page.render({
          canvas,
          canvasContext: context,
          transform: pixelRatio === 1 ? undefined : [pixelRatio, 0, 0, pixelRatio, 0, 0],
          viewport,
        })
        await task.promise
      } catch {
        // A render cancelled by scrolling away is not a failure.
        if (!cancelled && (!content || isCurrentTeamContent(content))) fail()
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
      canvas.width = 0
      canvas.height = 0
      page.cleanup()
    }
  }, [fail, near, page, publicRead, scale, width])

  return (
    <div
      className="mx-auto shrink-0 bg-white shadow-[0_1px_3px_var(--scrim)]"
      data-pdf-page={pageNumber}
      ref={frameRef}
      style={size ? { height: `${size.height}px`, width: `${size.width}px` } : { height: '60vh', width: '100%' }}
    >
      {failed ? (
        <p className="bg-[var(--panel)] p-4 text-sm text-[color:var(--tx2)]" role="status">
          {documentsT('publicLinks.pdfPageFailed', { page: pageNumber })}
        </p>
      ) : near && size ? (
        <canvas
          aria-label={t('pdf.namedPage', { title, page: pageNumber })}
          className="block"
          ref={canvasRef}
          role="img"
          style={{ height: `${size.height}px`, width: `${size.width}px` }}
        />
      ) : null}
    </div>
  )
}

/**
 * Draws uploaded PDFs as pixels, without depending on the host WebView's PDF
 * plugin. Every page is in one scrolling column, the way a person reads a
 * document: no Previous/Next, no page break to press through. Pages off
 * screen are left unpainted until they come near, so a 300-page file costs
 * what the pages being read cost.
 */
export const PdfPreview = ({ title, url, onReady, publicRead = false }: {
  title: string; url: string; onReady?: () => void; publicRead?: boolean
}) => {
  const { t } = useTranslation('common')
  const { t: documentsT } = useTranslation('knowledgeContent')
  const containerRef = useRef<HTMLDivElement>(null)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [state, setState] = useState<PdfState>({ document: null, error: false, loading: true })
  const [width, setWidth] = useState(0)
  const [renderError, setRenderError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [baseWidth, setBaseWidth] = useState(0)
  const [zoom, setZoom] = useState<number | null>(null)

  useEffect(() => {
    if (state.document && !state.error) onReady?.()
  }, [state.document, state.error, onReady])

  useEffect(() => {
    const content = publicRead ? null : readTeamContentContext()
    const request = new AbortController()
    const abort = () => request.abort()
    content?.signal.addEventListener('abort', abort, { once: true })
    if (content?.signal.aborted) abort()
    const active = () => !request.signal.aborted && (!content || isCurrentTeamContent(content))
    let loadingTask: ReturnType<typeof import('pdfjs-dist').getDocument> | null = null
    setState({ document: null, error: false, loading: true })
    setZoom(null)
    setBaseWidth(0)
    void (async () => {
      try {
        // The authenticated bytes already live at this object URL. Passing
        // data to PDF.js avoids another request from its worker and never runs
        // scripts or follows links embedded in an uploaded document.
        const bytes = new Uint8Array(await (await fetch(url, { signal: request.signal })).arrayBuffer())
        if (!active()) return
        const [{ default: pdfApiUrl }, { default: pdfWorkerUrl }] = await Promise.all([
          import('pdfjs-dist/build/pdf.min.mjs?url'),
          import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
        ])
        // A failed module import stays failed in Safari for the life of this
        // page. Request a fresh URL after a retry so a brief network failure
        // cannot leave the preview stuck until the whole app is reloaded.
        const apiUrl = new URL(pdfApiUrl, window.location.href)
        apiUrl.searchParams.set('nessie-pdf-runtime', `2-${attempt}`)
        const pdfjs = await import(/* @vite-ignore */ apiUrl.href) as typeof import('pdfjs-dist')
        if (!active()) return
        // The worker was once served as octet-stream with an immutable one-year
        // cache lifetime. Its content hash did not change when nginx's MIME type
        // was fixed, so existing browsers can still reuse the bad response.
        const workerUrl = new URL(pdfWorkerUrl, window.location.href)
        workerUrl.searchParams.set('nessie-worker-mime', `2-${attempt}`)
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.href
        loadingTask = pdfjs.getDocument({ data: bytes })
        const document = await loadingTask.promise
        if (active()) setState({ document, error: false, loading: false })
      } catch (error) {
        if (active()) {
          reportAdminFault(error, 'worker', { faultCode: 'pdf_worker_startup' })
          setState({ document: null, error: true, loading: false })
        }
      }
    })()
    return () => {
      request.abort()
      content?.signal.removeEventListener('abort', abort)
      void loadingTask?.destroy()
    }
  }, [url, attempt, publicRead])

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) setWidth(entry.contentRect.width)
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  const pageCount = state.document?.numPages ?? 0
  const failPage = useCallback(() => setRenderError(true), [])
  const scale = zoom ?? (baseWidth && width ? fitScale(baseWidth, width) : 1)

  return (
    <div
      className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[var(--panel)]"
      data-testid="pdf-preview"
      ref={containerRef}
    >
      {state.error || renderError ? (
        <div className="flex flex-col items-center gap-3 p-8 text-center text-sm text-[color:var(--tx3)]">
          <p>{publicRead ? documentsT('publicLinks.pdfFailed') : t('pdf.previewFailed')}</p>
          <button
            className="admin-button admin-button-secondary"
            onClick={() => {
              setRenderError(false)
              setAttempt((current) => current + 1)
            }}
            type="button"
          >
            {t('pdf.retry')}
          </button>
        </div>
      ) : state.loading ? (
        <div aria-label={t('pdf.loading')} className="p-8" role="status">
          <SkeletonBlock className="h-64 w-full" />
        </div>
      ) : null}
      {state.document && !renderError ? (
        <>
          <div className="pdf-preview-controls flex shrink-0 items-center justify-center gap-1 border-b border-[color:var(--sep)] p-2 text-sm">
            <button aria-label={t('pdf.zoomOut')} className="admin-button admin-button-secondary min-h-11 min-w-11"
              disabled={scale <= 0.25} onClick={() => setZoom(Math.max(0.25, scale - 0.25))} type="button">−</button>
            <button aria-label={t('pdf.fitWidth')} className="admin-button admin-button-secondary min-h-11 min-w-11"
              onClick={() => setZoom(null)} type="button">
              {zoom === null ? documentsT('publicLinks.pdfFit') : `${Math.round(zoom * 100)}%`}
            </button>
            <button aria-label={t('pdf.zoomIn')} className="admin-button admin-button-secondary min-h-11 min-w-11"
              disabled={scale >= 3} onClick={() => setZoom(Math.min(3, scale + 0.25))} type="button">+</button>
            {pageCount > 1 ? (
              <span className="ml-2 text-xs text-[color:var(--tx3)]">{t('pdf.pageCount', { count: pageCount })}</span>
            ) : null}
          </div>
          <div
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto overscroll-contain p-3"
            data-testid="pdf-page-scroll"
            ref={setScroller}
          >
            {Array.from({ length: pageCount }, (_, index) => (
              <PdfPage
                document={state.document as PDFDocumentProxy}
                key={index + 1}
                onError={failPage}
                onBaseWidth={index === 0 ? setBaseWidth : undefined}
                pageNumber={index + 1}
                publicRead={publicRead}
                scroller={scroller}
                title={title}
                width={width}
                zoom={zoom}
              />
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}
