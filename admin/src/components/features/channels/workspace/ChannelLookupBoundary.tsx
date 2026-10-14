import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChannelRecord } from '../../../../lib/api-client'
import { Notice } from '../../../primitives/Notice'
import { Skeleton } from '../../../primitives/Skeleton'

/** A missing channel is a lookup state, never an empty conversation or roster. */
export const ChannelLookupBoundary = ({ channel, children, query, requested }: {
  channel: ChannelRecord | null
  children: ReactNode
  query: { isPending: boolean; isError: boolean; refetch: () => Promise<unknown> }
  requested: boolean
}) => {
  const { t } = useTranslation('channels')
  if (channel) return children
  const unavailable = !query.isPending && (query.isError || requested)
  return (
    <div className="min-w-0 flex-1 p-4" data-testid="channel-lookup-boundary">
      {query.isPending ? <Skeleton variant="feed" /> : (
        <Notice role={unavailable ? 'alert' : undefined} tone={unavailable ? 'danger' : 'neutral'}>
          {unavailable ? t('thread.loadError') : t('common:noMatches')}
          {unavailable ? (
            <button className="admin-button admin-button-secondary ml-3" onClick={() => {
              void query.refetch()
            }} type="button">{t('common:retry')}</button>
          ) : null}
        </Notice>
      )}
    </div>
  )
}
