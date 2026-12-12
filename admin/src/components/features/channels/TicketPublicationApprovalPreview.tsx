import { SkeletonBlock } from '../../primitives/Skeleton'
import { useTranslation } from 'react-i18next'
import { useCallback, useEffect } from 'react'
import type { TicketCommentPublicationPreview } from '@nessie/schemas'
import { useAuthedImage } from '../../shared/AuthedAttachmentImage'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { PROVIDER_LABEL } from '../../../facades/board-sources/hooks'

const renderPlainText = (text: string) => text

type FileState = (id: string, ready: boolean) => void
const Screenshot = ({ id, path, name, onFileState }: {
  id: string; path: string; name: string; onFileState?: FileState
}) => {
  const token = useOptionalAuthSession()?.token ?? null
  const { status, url } = useAuthedImage(path, token)
  const { t } = useTranslation('channels')
  useEffect(() => { if (status !== 'ready') onFileState?.(id, false) }, [id, status, onFileState])
  return status === 'ready' && url
    ? <img alt={name} className="max-h-80 max-w-full rounded border border-[color:var(--sep)] object-contain"
      onError={() => onFileState?.(id, false)} onLoad={() => onFileState?.(id, true)} src={url} />
    : status === 'loading' ? <span aria-label={t('child.approvalGate.screenshotLoading')} role="status">
      <SkeletonBlock as="span" className="inline-block h-32 w-48 max-w-full" />
    </span> : <span className="text-xs text-[color:var(--tx3)]">{t('child.approvalGate.screenshotUnavailable')}</span>
}

/** Only this draft's copied screenshot inventory can load bytes in the frozen Markdown. */
export const TicketPublicationApprovalPreview = ({ draft, onFileState }: {
  draft: TicketCommentPublicationPreview; onFileState?: FileState
}) => {
  const { t } = useTranslation('channels')
  const renderImage = useCallback(({ src, alt }: { src?: string; alt?: string }) => {
    const file = draft.files.find((candidate) => candidate.previewPath === src)
    return file ? <Screenshot id={file.id} name={alt || file.filename}
      onFileState={onFileState} path={file.previewPath} /> : null
  }, [draft.files, onFileState])
  return (
    <section className="mt-3 rounded border border-[color:var(--warning-border)] bg-[color:var(--panel)] p-3 text-xs"
      data-testid="ticket-publication-preview">
      <p className="font-semibold text-[color:var(--tx)]">{t('child.approvalGate.ticketCommentToPublish')}</p>
      <p className="mt-1 break-words text-[color:var(--tx2)]">
        {PROVIDER_LABEL[draft.destination.provider]} · {draft.destination.externalKey ?? draft.destination.ticketTitle}
        {draft.destination.externalKey ? ` · ${draft.destination.ticketTitle}` : ''}
      </p>
      <div className="mt-3 text-sm" data-testid="ticket-publication-body">
        <MessageMarkdown allowRemoteImages={false} renderInlineText={renderPlainText} renderImage={renderImage}>
          {draft.body}
        </MessageMarkdown>
      </div>
      <div className="mt-2 grid gap-2">
        {draft.files.filter((file) => !file.inline).map((file) => (
          <figure key={file.id}>
            <Screenshot id={file.id} name={file.filename} onFileState={onFileState} path={file.previewPath} />
            <figcaption className="mt-1 break-words text-[color:var(--tx3)]">{file.filename}</figcaption>
          </figure>
        ))}
      </div>
      {draft.awaitsAnswer ? <p className="mt-2 text-[color:var(--tx3)]">{t('child.approvalGate.ticketAwaitsAnswer')}</p> : null}
      {draft.state === 'unknown' ? <p className="mt-2 text-[color:var(--danger-text)]" role="status">
        {t('child.approvalGate.publicationUnknown')}
      </p> : null}
    </section>
  )
}
