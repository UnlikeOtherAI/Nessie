import type { StreamCardPreviewEvent } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { ChatCardShell } from '../../shared/ChatCardShell'
import { SkeletonBlock } from '../../primitives/Skeleton'

// A preview is only text. The committed message owns every control, including
// links and input state, and gets its permissions from the viewer's presenter.
export const InFlightCard = ({ event, compact }: { event: StreamCardPreviewEvent; compact: boolean }) => {
  const { t } = useTranslation('channels')
  const { preview } = event
  if (preview.phase === 'closed') return null
  return (
    <div
      className={`my-1 ${compact ? 'ml-16 mr-5' : 'mx-5'}`}
      data-card-preview={event.cardId}
    >
      <ChatCardShell>
        <div className="text-xs text-[color:var(--tx3)]" role="status">{t('thinking.preparingCard')}</div>
        {preview.phase === 'preparing'
          ? <SkeletonBlock className="mt-2 h-3 w-2/3 max-w-64" />
          : <>
              <div className="mt-1 break-words text-sm font-semibold">{preview.title}</div>
              {preview.detail ? <p className="mt-1 break-words text-sm">{preview.detail}</p> : null}
            </>}
      </ChatCardShell>
    </div>
  )
}
