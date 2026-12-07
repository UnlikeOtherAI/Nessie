import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import type { AuthedTextState } from '../../../hooks/useAuthedFile'
import { Skeleton } from '../../primitives/Skeleton'
import { Dialog } from '../../shared/Dialog'

type Props = {
  canWrite: boolean
  source: AuthedTextState
  page: KnowledgePageRecord
  previewOpen: boolean
  onClosePreview: () => void
  onEdit: () => void
  onFinish: () => void
  onSave?: (html: string, version: string) => Promise<void>
}

export function InteractiveHtmlPreview({ canWrite, source, page, previewOpen,
  onClosePreview, onEdit, onFinish, onSave }: Props) {
  const { t } = useTranslation('knowledgeContent')
  const [draft, setDraft] = useState<string | null>(null)
  const [renderedDraft, setRenderedDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (draft === null) return
    const timer = window.setTimeout(() => setRenderedDraft(draft), 350)
    return () => window.clearTimeout(timer)
  }, [draft])
  const preview = draft === null ? source.text : renderedDraft ?? source.text
  const finish = () => {
    setDraft(null)
    setRenderedDraft(null)
    setFailed(false)
    onFinish()
  }
  const save = async () => {
    if (!onSave || !canWrite || draft === null || !page.latestVersion) return
    setSaving(true)
    try {
      await onSave(draft, page.latestVersion.id)
      finish()
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  if (source.loading) return <Skeleton label={t('loadingPreview')} variant="detail" />
  if (source.error || source.truncated || source.text === null) return <p role="alert">{t('htmlLoadError')}</p>
  const frame = <PrototypeFrame html={preview ?? ''} title={page.title} />
  return <div data-nessie-document-editing={draft !== null ? '' : undefined}>
    {canWrite && <div className="mb-3 flex flex-wrap gap-2">
      {draft === null
        ? <button className="admin-button admin-button-secondary admin-button-compact" type="button"
          onClick={() => { onEdit(); setDraft(source.text) }}>{t('editHtmlSource')}</button>
        : <>
          <button className="admin-button admin-button-secondary admin-button-compact" type="button"
            disabled={saving} onClick={finish}>{t('cancel')}</button>
          <button className="admin-button admin-button-primary admin-button-compact" type="button"
            disabled={saving} onClick={() => void save()}>{saving ? t('saving') : t('saveVersion')}</button>
        </>}
      {failed && <span role="alert">{t('htmlSaveError')}</span>}
    </div>}
    <div className={draft === null ? '' : 'grid gap-3 lg:grid-cols-2'}>
      {draft !== null && <textarea aria-label={t('editHtmlSource')} spellCheck={false} disabled={saving || !canWrite}
        className="h-[25dvh] w-full rounded-lg border border-[color:var(--sep)] bg-[color:var(--sb)] p-3 font-mono text-sm lg:h-[65dvh]"
        value={draft} onChange={event => setDraft(event.target.value)} />}
      {previewOpen
        ? <Dialog open onClose={onClosePreview} size="full" title={t('htmlPreview')}>{frame}</Dialog>
        : frame}
    </div>
  </div>
}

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
    className="min-w-0 h-[65dvh] w-full rounded-lg border border-[color:var(--sep)] bg-white"
    data-testid="interactive-html-preview" ref={shell} onLoad={connect} src="/html-prototype-preview.html" />
}
