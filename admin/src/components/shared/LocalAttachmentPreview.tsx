import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { PdfPreview } from './PdfPreview'
import { QueryState } from './QueryState'
import type { AttachmentPreviewKind } from './attachment-preview-kind'

/** Local bytes use the same safe preview classification as downloaded attachments. */
export const LocalAttachmentPreview = ({ blob, kind, filename, fallback }: {
  blob: Blob; kind: AttachmentPreviewKind; filename: string; fallback: ReactNode
}) => {
  const { t } = useTranslation('common')
  const [source, setSource] = useState<{ blob: Blob; url: string; text?: string } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    setFailed(false)
    const safe = kind === 'pdf' ? blob.slice(0, blob.size, 'application/pdf') : blob
    const url = URL.createObjectURL(safe)
    if (kind === 'text') {
      void blob.slice(0, 512 * 1024).text().then(text => {
        if (current) setSource({ blob, url, text })
      }).catch(() => { if (current) setFailed(true) })
    } else setSource({ blob, url })
    return () => { current = false; URL.revokeObjectURL(url) }
  }, [blob, kind])
  const ready = source?.blob === blob ? source : null
  if (kind === 'unsupported' || failed) return fallback
  return <QueryState loadingVariant="detail" loadingLabel={t('textPreview.loading')} errorLabel={t('textPreview.unavailable')}
    query={{ isLoading: !ready, isError: false, refetch: () => setFailed(false) }}>
    {() => kind === 'text' ? <div className="w-full">
      {blob.size > 512 * 1024 ? <p className="p-4 text-sm">{t('textPreview.truncated')}</p> : null}
      <pre className="whitespace-pre-wrap break-words p-4 text-sm text-[color:var(--tx)]">{ready?.text}</pre>
    </div> : kind === 'pdf' ? <div className="h-[calc(100dvh-7rem)] w-full sm:h-[calc(100dvh-9rem)]">
      <PdfPreview title={filename} url={ready!.url} />
    </div> : kind === 'audio' ? <audio aria-label={filename} controls preload="metadata" src={ready!.url} />
      : kind === 'video' ? <video aria-label={filename} className="max-h-[calc(100dvh-9rem)] max-w-full"
        controls preload="metadata" src={ready!.url} />
        : <img alt={filename} className="max-h-[calc(100dvh-9rem)] max-w-full object-contain"
          decoding="async" onError={() => setFailed(true)} src={ready!.url} />}
  </QueryState>
}
