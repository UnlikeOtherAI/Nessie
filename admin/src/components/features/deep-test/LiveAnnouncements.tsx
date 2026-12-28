import { useTranslation } from 'react-i18next'

import { Button } from '../../primitives/Button'
import { Notice } from '../../primitives/Notice'
import type { FindingAnnouncement } from '../../../lib/deep-test-model'
import { SeverityPill, TrackPill } from './deep-test-words'

/** The findings a running review has just made, newest first, until the reader clears them. */
export const LiveAnnouncements = ({ announcements, onClear, onOpen, withTracks }: {
  announcements: readonly FindingAnnouncement[]
  onClear?: () => void
  onOpen: (findingId: string) => void
  withTracks: boolean
}) => {
  const { t } = useTranslation('deepTest')
  if (announcements.length === 0) return null
  return (
    <Notice data-testid="deep-test-live-announcements" tone="info">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-[color:var(--tx)]">
            {t('live.announcementsTitle', { count: announcements.length })}
          </span>
          {onClear ? <Button compact onClick={onClear}>{t('live.clear')}</Button> : null}
        </div>
        <div className="grid gap-1.5">
          {announcements.slice(0, 6).map((item) => (
            <div key={`${item.eventSeq}-${item.findingId}`} className="flex flex-wrap items-center gap-2 text-xs">
              {withTracks && item.track ? <TrackPill track={item.track} /> : null}
              <SeverityPill severity={item.severity} />
              <button className="text-left font-medium text-[color:var(--accent)] underline" onClick={() => onOpen(item.findingId)}
                type="button">{item.title}</button>
              {item.where ? <span className="font-mono text-[color:var(--tx3)]">{item.where}</span> : null}
            </div>
          ))}
        </div>
      </div>
    </Notice>
  )
}
