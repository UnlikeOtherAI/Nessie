import { useTranslation } from 'react-i18next'
import { parseEmailDocumentAddress } from '@nessie/schemas'
import { usePageInfo } from '../../../facades/knowledge/finder-hooks'
import { formatBytes } from '../../../lib/format-bytes'
import { Icon } from '../../primitives/icons'
import { MessageLink } from '../MessageLink'
import { useMediaAnnotation } from './use-media-annotation'

/** An email document card, with its current metadata from the authorized page read. */
export const MarkdownDocumentCard = ({ href, title, onRemove, shared }: {
  href: string
  title: string
  onRemove?: () => void
  shared?: boolean
}) => {
  const { t } = useTranslation('common')
  const { issue, help } = useMediaAnnotation({ href, title, shared })
  const address = parseEmailDocumentAddress(href)
  const page = usePageInfo(address?.pageId).data
  const document = page?.home.spaceId === address?.spaceId ? page : undefined
  const mime = document?.mime
  const kind = mime === 'application/pdf' ? 'pdf'
    : mime?.startsWith('video/') ? 'video'
    : document?.kind === 'file' ? 'file' : 'document'
  const size = document?.sizeBytes ? formatBytes(Number(document.sizeBytes)) : null
  const content = (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <Icon name="fileText" size="lg" />
      <span className="min-w-0">
        <span className="block break-words font-medium">{title}</span>
        <span className="block text-xs text-[color:var(--tx3)]">
          {t(`markdownEditor.cardKind.${kind}`)}{size ? ` · ${size}` : null}
        </span>
        {issue || help ? <span className={`block text-xs ${issue
          ? 'text-[color:var(--danger)]' : 'text-[color:var(--tx2)]'}`}>{issue ?? help}</span> : null}
      </span>
    </span>
  )
  return (
    <div className={`my-2 flex min-h-11 w-fit min-w-0 max-w-full items-center gap-3 rounded-lg border px-3 py-1.5
      ${issue ? 'border-[color:var(--danger)] outline outline-[color:var(--danger)]' : 'border-[color:var(--sep)]'}`}
      data-media-error={!!issue} data-testid="markdown-document-card">
      {onRemove ? content : <MessageLink href={href}>{content}</MessageLink>}
      {onRemove ? (
        <button aria-label={t('markdownEditor.removeDocument', { title })}
          className="admin-button admin-button-secondary admin-button-compact min-h-11! min-w-11"
          onClick={onRemove} type="button">
          <Icon name="x" />
        </button>
      ) : null}
    </div>
  )
}
