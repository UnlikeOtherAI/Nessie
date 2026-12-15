import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { reportAdminFault } from '../../lib/error-reporting'
import type { PDFDocumentProxy, PDFWorker, RenderTask } from 'pdfjs-dist'

type PdfState = { document: PDFDocumentProxy | null; error: boolean; loading: boolean }
const PDF_LOAD_TIMEOUT_MS = 30_000

const isExpectedPdfError = (error: unknown): boolean => {
  const name = (error as { name?: unknown } | null)?.name
  return name === 'InvalidPDFException' || name === 'PasswordException'
}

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

  useEffect(() => {
    let cancelled = false
    let loaded = false
    let failed = false
    let worker: Worker | undefined
    let pdfWorker: PDFWorker | undefined
    let deadline: ReturnType<typeof setTimeout> | undefined
    let loadingTask: ReturnType<typeof import('pdfjs-dist').getDocument> | null = null
    setState({ document: null, error: false, loading: true })
    setPageNumber(1)

    const stop = () => {
      clearTimeout(deadline)
      const task = loadingTask
      const port = worker
      const wrapper = pdfWorker
      loadingTask = null
      worker = undefined
      pdfWorker = undefined
      port?.removeEventListener('error', onWorkerFault)
      port?.removeEventListener('messageerror', onWorkerFault)
      const terminate = () => {
        wrapper?.destroy()
        port?.terminate()
      }
      if (task && loaded && !failed) {
        const limit = setTimeout(terminate, 1_000)
        void task.destroy().catch(() => undefined).then(() => {
          clearTimeout(limit)
          terminate()
        })
      } else {
        void task?.destroy().catch(() => undefined)
        terminate()
      }
    }
    const fail = (error?: unknown) => {
      if (cancelled || failed) return
      failed = true
      if (deadline !== undefined && !isExpectedPdfError(error)) {
        reportAdminFault(error, 'worker', { faultCode: loaded ? 'pdf_worker_runtime' : 'pdf_worker_startup' })
      }
      setState({ document: null, error: true, loading: false })
      stop()
    }
    const onWorkerFault = (event: Event) => {
      event.preventDefault()
      fail()
    }
    void (async () => {
      try {
        // The authenticated bytes already live at this object URL. Passing
        // data to PDF.js avoids another request from its worker and never runs
        // scripts or follows links embedded in an uploaded document.
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer())
        if (cancelled) return
        deadline = setTimeout(() => fail(), PDF_LOAD_TIMEOUT_MS)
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
        if (cancelled || failed) return
        // The worker was once served as octet-stream with an immutable one-year
        // cache lifetime. Its content hash did not change when nginx's MIME type
        // was fixed, so existing browsers can still reuse the bad response.
        const workerUrl = new URL(pdfWorkerUrl, window.location.href)
        workerUrl.searchParams.set('nessie-worker-mime', `2-${attempt}`)
        worker = new Worker(workerUrl, { type: 'module' })
        worker.addEventListener('error', onWorkerFault)
        worker.addEventListener('messageerror', onWorkerFault)
        pdfWorker = pdfjs.PDFWorker.create({ port: worker })
        loadingTask = pdfjs.getDocument({ data: bytes, worker: pdfWorker })
        const document = await loadingTask.promise
        if (cancelled || failed) return
        clearTimeout(deadline)
        loaded = true
        setState({ document, error: false, loading: false })
      } catch (error) {
        fail(error)
      }
    })()
    return () => {
      cancelled = true
      stop()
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
    let cancelled = false
    let task: RenderTask | null = null
    setRenderError(false)
    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber)
        if (cancelled) return
        const base = page.getViewport({ scale: 1 })
        const scale = Math.min(2, width / base.width)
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
      } catch (error) {
        if (!cancelled) {
          if (!isExpectedPdfError(error)) reportAdminFault(error, 'worker', { faultCode: 'pdf_worker_runtime' })
          setRenderError(true)
        }
      }
    })()
    return () => {
      cancelled = true
      task?.cancel()
    }
  }, [pageNumber, state.document, width])

  return (
    <div className="flex h-full min-h-0 w-full flex-col" ref={containerRef}>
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
          <div className="min-h-0 flex-1 overflow-auto p-3">
            <canvas aria-label={t('pdf.namedPage', { title, page: pageNumber })} className="mx-auto" ref={canvasRef} role="img" />
          </div>
          {state.document.numPages > 1 ? (
            <div className="flex items-center justify-center gap-3 border-t border-[color:var(--sep)] p-2 text-sm">
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={pageNumber === 1} onClick={() => setPageNumber((page) => page - 1)} type="button">{t('pagination.previous')}</button>
              <span>{t('pagination.pageOf', { page: pageNumber, total: state.document.numPages })}</span>
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={pageNumber === state.document.numPages} onClick={() => setPageNumber((page) => page + 1)} type="button">{t('pagination.next')}</button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
