import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { useAuthedTextFromPath } from '../../../hooks/useAuthedFile'
import { isCurrentTeamContent, readTeamContentContext } from '../../../lib/team-content-context'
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

const HtmlFileDocument = ({
  canWrite, downloadPath, onClosePreview, onSave, page, pages, previewOpen, token,
  onEditingChange,
}: Props & { onEditingChange: (editing: boolean) => void }) => {
  const { t } = useTranslation('knowledgeContent')
  const [baseline] = useState(() => ({ downloadPath, page, pages }))
  const context = useRef(readTeamContentContext()).current
  const source = useAuthedTextFromPath(baseline.downloadPath, token, MAX_HTML_BYTES)
  const retained = useRef<{ prepared: PreparedHtml; source: string } | null>(null)
  const [prepared, setPrepared] = useState<PreparedHtml | null>(null)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const mounted = useRef(true)
  const previewFrame = useRef<HTMLIFrameElement>(null)
  const versionId = baseline.page.latestVersion?.id
  useEffect(() => {
    if (!canWrite && frame.current?.contentDocument?.body) frame.current.contentDocument.body.contentEditable = 'false'
  }, [canWrite])

  useEffect(() => {
    if (retained.current || source.loading || source.text === null || source.truncated) return
    let cancelled = false
    const original = source.text
    void prepareHtmlFile(original, baseline.page, baseline.pages, token).then((value) => {
      if (cancelled || !isCurrentTeamContent(context)) value.release()
      else {
        retained.current = { prepared: value, source: original }
        setPrepared(value)
      }
    }).catch(() => { if (!cancelled) setError(true) })
    return () => {
      cancelled = true
    }
  }, [source.text, source.loading, source.truncated, baseline, context, token])

  useEffect(() => {
    mounted.current = true
    const retire = () => {
      retained.current?.prepared.release()
      retained.current = null
      if (frame.current) frame.current.srcdoc = ''
      if (previewFrame.current) previewFrame.current.srcdoc = ''
      setPrepared(null)
    }
    context.signal.addEventListener('abort', retire, { once: true })
    return () => {
      mounted.current = false
      context.signal.removeEventListener('abort', retire)
      retire()
    }
  }, [context])

  const enableEditing = () => {
    const doc = frame.current?.contentDocument
    if (!doc) return
    doc.body.contentEditable = 'true'
    doc.body.spellcheck = true
    doc.body.focus()
    setEditing(true)
    onEditingChange(true)
  }
  const cancel = () => {
    if (frame.current && prepared) frame.current.srcdoc = prepared.html
    setEditing(false)
    onEditingChange(false)
    setError(false)
  }
  const save = async () => {
    const doc = frame.current?.contentDocument
    if (!canWrite || !isCurrentTeamContent(context) || !doc || !prepared || !versionId) return
    // Keep the uploaded document's head, including metadata and CSS links.
    // Only the visually edited body becomes the next file version.
    const original = new DOMParser().parseFromString(retained.current?.source ?? '', 'text/html')
    original.body.innerHTML = prepared.restore(doc.body.innerHTML)
    const html = `<!DOCTYPE html>\n${original.documentElement.outerHTML}`
    setSaving(true)
    setError(false)
    try {
      await onSave(html, versionId)
      if (!mounted.current || !isCurrentTeamContent(context)) return
      doc.body.contentEditable = 'false'
      setEditing(false)
      onEditingChange(false)
    } catch {
      setError(true)
    } finally {
      setSaving(false)
    }
  }

  if (!prepared && (source.loading || (!source.error && !source.truncated && !error))) {
    return <p className="py-12 text-center text-sm text-[color:var(--tx3)]">{t('loadingPreview')}</p>
  }
  if (!prepared) {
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
            ref={previewFrame}
            sandbox="allow-same-origin"
            srcDoc={prepared.html}
            title={page.title}
          />
        </Dialog>
      ) : null}
    </>
  )
}

/** Keep the document, original head, asset mappings and version together until Save or Cancel. */
export const HtmlFileViewer = (props: Props) => {
  const [editingVersion, setEditingVersion] = useState<{ pageId: string; versionId: string | undefined } | null>(null)
  const version = editingVersion?.pageId === props.page.id
    ? editingVersion.versionId : props.page.latestVersion?.id
  return <HtmlFileDocument {...props} key={`${props.page.id}:${version}`} onEditingChange={(editing) => {
    setEditingVersion(editing ? { pageId: props.page.id, versionId: version } : null)
  }} />
}
