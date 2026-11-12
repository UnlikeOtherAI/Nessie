import { Skeleton } from '../../primitives/Skeleton'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { Dialog } from '../../shared/Dialog'
import { prepareHtmlFile, type PreparedHtml } from './html-file-document'

const MAX_HTML_BYTES = 8 * 1024 * 1024

type Props = {
  canWrite: boolean
  downloadPath: string
  onClosePreview: () => void
  onSave: (html: string, versionId: string) => Promise<void>
  page: KnowledgePageRecord
  pages: KnowledgePageRecord[]
  previewOpen: boolean
  token: string | null
}

export const HtmlFileViewer = ({
  canWrite, downloadPath, onClosePreview, onSave, page, pages, previewOpen, token,
}: Props) => {
  const { t } = useTranslation('knowledgeContent')
  const source = useAuthedTextFromPath(downloadPath, token, MAX_HTML_BYTES)
  const [prepared, setPrepared] = useState<PreparedHtml | null>(null)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const versionId = page.latestVersion?.id

  useEffect(() => {
    if (source.text === null || source.truncated) return
    let cancelled = false
    let result: PreparedHtml | null = null
    void prepareHtmlFile(source.text, page, pages, token).then((value) => {
      if (cancelled) value.release()
      else {
        result = value
        setPrepared(value)
      }
    }).catch(() => { if (!cancelled) setError(true) })
    return () => {
      cancelled = true
      result?.release()
      setPrepared(null)
    }
  }, [source.text, source.truncated, page, pages, token])

  const enableEditing = () => {
    const doc = frame.current?.contentDocument
    if (!doc) return
    doc.body.contentEditable = 'true'
    doc.body.spellcheck = true
    doc.body.focus()
    setEditing(true)
  }
  const cancel = () => {
    if (frame.current && prepared) frame.current.srcdoc = prepared.html
    setEditing(false)
    setError(false)
  }
  const save = async () => {
    const doc = frame.current?.contentDocument
    if (!doc || !prepared || !versionId) return
    // Keep the uploaded document's head, including metadata and CSS links.
    // Only the visually edited body becomes the next file version.
    const original = new DOMParser().parseFromString(source.text ?? '', 'text/html')
    original.body.innerHTML = prepared.restore(doc.body.innerHTML)
    const html = `<!DOCTYPE html>\n${original.documentElement.outerHTML}`
    setSaving(true)
    setError(false)
    try {
      await onSave(html, versionId)
      setEditing(false)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  if (source.loading || (!prepared && !source.error && !source.truncated && !error)) {
    return <Skeleton className="p-4" label={t('loadingPreview')} variant="detail" />
  }
  if (source.error || source.truncated || !prepared) {
    return <p className="py-12 text-center text-sm text-[color:var(--danger-text)]">{t('htmlLoadError')}</p>
  }
  return (
    <>
      {canWrite ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => frame.current?.contentDocument?.execCommand('bold')} type="button"><strong>B</strong></button>
              <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => frame.current?.contentDocument?.execCommand('italic')} type="button"><em>I</em></button>
              <button className="admin-button admin-button-secondary admin-button-compact" disabled={saving} onClick={cancel} type="button">{t('cancel')}</button>
              <button className="admin-button admin-button-primary admin-button-compact" disabled={saving} onClick={() => void save()} type="button">{saving ? t('saving') : t('saveVersion')}</button>
            </>
          ) : (
            <button className="admin-button admin-button-secondary admin-button-compact" onClick={enableEditing} type="button">{t('editHtml')}</button>
          )}
          {error ? <span className="text-sm text-[color:var(--danger-text)]">{t('htmlSaveError')}</span> : null}
        </div>
      ) : null}
      <iframe
        className="h-[70vh] w-full rounded-lg border border-[color:var(--sep)] bg-white"
        data-testid="html-file-detail"
        data-nessie-document-editing={editing ? '' : undefined}
        ref={frame}
        sandbox="allow-same-origin"
        srcDoc={prepared.html}
        title={page.title}
      />
      {previewOpen ? (
        <Dialog onClose={onClosePreview} open size="full" title={t('htmlPreview')}>
          <iframe
            className="h-[calc(100dvh-8rem)] w-full bg-white"
            data-testid="html-file-preview"
            sandbox="allow-same-origin"
            srcDoc={prepared.html}
            title={page.title}
          />
        </Dialog>
      ) : null}
    </>
  )
}
