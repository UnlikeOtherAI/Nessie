import { useTranslation } from 'react-i18next'
import {
  useDocumentStreamSnapshot,
  type DocumentStreamStore,
} from '../../../facades/threads/document-stream-store'
import {
  isDocumentStreamActive,
  type DocumentStreamEntry,
} from '../../../facades/threads/document-stream-entries'

type DocumentStreamChipProps = {
  entry: DocumentStreamEntry
  onOpen: (sessionId: string) => void
  store: DocumentStreamStore
}

const statusLabel = (
  entry: DocumentStreamEntry,
  chars: number,
  t: (key: string, options?: { count: number }) => string,
): string => {
  if (isDocumentStreamActive(entry)) {
    return t('child.documentStream.charsCount', { count: chars })
  }
  if (entry.status === 'saved') {
    return t('child.documentStream.saved')
  }
  if (entry.status === 'cancelled') {
    return t('child.documentStream.stopped')
  }
  return t('child.documentStream.notSaved')
}

/**
 * The minimized document: a pill in the feed that says what is being written
 * and how far it has got, and puts the popup back. Minimizing never cancels —
 * the generation is untouched server-side — so this is also what a reader
 * returning to the conversation clicks.
 */
export const DocumentStreamChip = ({ entry, onOpen, store }: DocumentStreamChipProps) => {
  const { t } = useTranslation('channels')
  const live = useDocumentStreamSnapshot(store, entry)
  const streaming = isDocumentStreamActive(live)

  return (
    <div className="px-5 py-1">
      <button
        className={[
          'inline-flex max-w-full items-center gap-2 rounded-full border border-dashed',
          'border-[color:var(--sep)] bg-[var(--overlay-weak)] px-3 py-1',
          'text-xs text-[color:var(--tx2)] transition-colors',
          'hover:bg-[color:var(--main-hover)]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
        ].join(' ')}
        data-testid="document-stream-chip"
        onClick={() => onOpen(live.sessionId)}
        type="button"
      >
        <span aria-hidden="true">📝</span>
        <span className="min-w-0 truncate font-semibold text-[var(--tx2)]">
          {live.title ?? t('child.documentStream.writing')}
        </span>
        <span className="flex-shrink-0 text-[color:var(--tx3)]">
          {statusLabel(live, live.markdown.length, t)}
        </span>
        {streaming ? (
          <span aria-hidden="true" className="thinking-dots">
            <span />
            <span />
            <span />
          </span>
        ) : null}
      </button>
    </div>
  )
}
