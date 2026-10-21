import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'

type PdfState = { document: PDFDocumentProxy | null; error: boolean; loading: boolean }

/** Draws uploaded PDFs as pixels, without depending on the host WebView's PDF plugin. */
export const PdfPreview = ({ title, url }: { title: string; url: string }) => {
  const { t } = useTranslation('common')
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<PdfState>({ document: null, error: false, loading: true })
  const [pageNumber, setPageNumber] = useState(1)
  const [width, setWidth] = useState(0)
  const [renderError, setRenderError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [zoom, setZoom] = useState(1)

  useEffect(() => {
    const content = readTeamContentContext()
    let cancelled = false
    let document: PDFDocumentProxy | null = null
    let loadingTask: ReturnType<typeof import('pdfjs-dist').getDocument> | null = null
    setState({ document: null, error: false, loading: true })
    setPageNumber(1)
    setZoom(1)
    void (async () => {
      try {
        // The authenticated bytes already live at this object URL. Passing
        // data to PDF.js avoids another request from its worker and never runs
        // scripts or follows links embedded in an uploaded document.
        const bytes = new Uint8Array(await (await fetch(url, { signal: content.signal })).arrayBuffer())
        if (cancelled || !isCurrentTeamContent(content)) return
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
        if (cancelled || !isCurrentTeamContent(content)) return
        // The worker was once served as octet-stream with an immutable one-year
        // cache lifetime. Its content hash did not change when nginx's MIME type
        // was fixed, so existing browsers can still reuse the bad response.
        const workerUrl = new URL(pdfWorkerUrl, window.location.href)
        workerUrl.searchParams.set('nessie-worker-mime', `2-${attempt}`)
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl.href
        loadingTask = pdfjs.getDocument({ data: bytes })
        document = await loadingTask.promise
        if (!cancelled && isCurrentTeamContent(content)) setState({ document, error: false, loading: false })
      } catch {
        if (!cancelled && isCurrentTeamContent(content)) setState({ document: null, error: true, loading: false })
      }
    })()
    return () => {
      cancelled = true
      void loadingTask?.destroy()
      if (document && !loadingTask) void document.destroy()
    }
  }, [url, attempt])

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

  useEffect(() => {
    const pdf = state.document
    const canvas = canvasRef.current
    if (!pdf || !canvas || width <= 0) return
    const content = readTeamContentContext()
    let cancelled = false
    let task: RenderTask | null = null
    setRenderError(false)
    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber)
        if (cancelled || !isCurrentTeamContent(content)) return
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(2, Math.max(1, width - 24) / base.width) * zoom
        const viewport = page.getViewport({ scale })
        const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
        canvas.width = Math.ceil(viewport.width * pixelRatio)
        canvas.height = Math.ceil(viewport.height * pixelRatio)
        canvas.style.width = `${viewport.width}px`
        canvas.style.height = `${viewport.height}px`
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
        if (!cancelled && isCurrentTeamContent(content)) setRenderError(true)
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pageNumber, state.document, width, zoom])

  return (
    <div
      className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-lg border border-[color:var(--sep)] bg-[var(--panel)]"
      data-testid="pdf-preview"
      ref={containerRef}
    >
      {state.error || renderError ? (
        <div className="flex flex-col items-center gap-3 p-8 text-center text-sm text-[color:var(--tx3)]">
          <p>{t('pdf.previewFailed')}</p>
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
        <p className="p-8 text-center text-sm text-[color:var(--tx3)]">{t('pdf.loading')}</p>
      ) : null}
      {state.document && !renderError ? (
        <>
          <div className="pdf-preview-controls flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-[color:var(--sep)] p-2 text-sm">
            <button aria-label={t('pdf.zoomOut')} className="admin-button admin-button-secondary min-h-11 min-w-11"
              disabled={zoom <= 0.5} onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))} type="button">−</button>
            <button aria-label={t('pdf.fitWidth')} className="admin-button admin-button-secondary min-h-11 min-w-11"
              onClick={() => setZoom(1)} type="button">{Math.round(zoom * 100)}%</button>
            <button aria-label={t('pdf.zoomIn')} className="admin-button admin-button-secondary min-h-11 min-w-11"
              disabled={zoom >= 3} onClick={() => setZoom((value) => Math.min(3, value + 0.25))} type="button">+</button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-3" data-testid="pdf-page-scroll">
            <canvas aria-label={t('pdf.namedPage', { title, page: pageNumber })} className="mx-auto" ref={canvasRef} role="img" />
          </div>
          {state.document.numPages > 1 ? (
            <div className="pdf-preview-controls flex shrink-0 flex-wrap items-center justify-center gap-3 border-t border-[color:var(--sep)] p-2 text-sm">
              <button className="admin-button admin-button-secondary min-h-11 min-w-11" disabled={pageNumber === 1} onClick={() => setPageNumber((page) => page - 1)} type="button">{t('pagination.previous')}</button>
              <span>{t('pagination.pageOf', { page: pageNumber, total: state.document.numPages })}</span>
              <button className="admin-button admin-button-secondary min-h-11 min-w-11" disabled={pageNumber === state.document.numPages} onClick={() => setPageNumber((page) => page + 1)} type="button">{t('pagination.next')}</button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
