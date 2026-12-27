import type { LiveProgressRecord } from '@nessie/schemas'
import type { TFunction } from 'i18next'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Switch } from '../../../components/primitives/Switch'
import { EmptyState } from '../../../components/shared/EmptyState'
import { QueryState } from '../../../components/shared/QueryState'
import { Row, RowList } from '../../../components/shared/RowList'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
import { projectBoardColumnName } from '../../../facades/boards/board-name-presentation'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useLiveProgress, useStopLiveProgress } from '../../../facades/live-progress/hooks'
import { FeedbackBanner } from '../FeedbackBanner'
import { useLiveProgressSiteAgent } from './useLiveProgressSiteAgent'

/** What a person calls it by: the work's own name, or how many tickets it is. */
export const liveProgressName = (record: LiveProgressRecord, t: TFunction<'settings'>): string =>
  record.content?.title
    ?? (record.ticketCount > 0 ? t('notifications.live.ticketCount', { count: record.ticketCount })
      : t('notifications.live.checklist'))

/** Whose work it is and how it stands. */
export const liveProgressStanding = (record: LiveProgressRecord, t: TFunction<'settings'>): string => {
  const { agentName, content } = record
  if (!content) return `${agentName} · ${t('notifications.live.starting')}`
  const step = content.detail && projectBoardColumnName({ name: content.detail, systemNameKey: content.detailKey }, t)
  return [
    agentName,
    t(`notifications.live.state.${content.state}`),
    content.total > 0
      ? t(`notifications.live.${content.parts}`, { done: content.done, total: content.total }) : null,
    step,
  ].filter(Boolean).join(' · ')
}

export const LiveProgressList = ({ onStop, pendingId, records }: {
  onStop: (id: string) => void
  /** The one whose Stop is on its way, if any. */
  pendingId: string | null
  records: readonly LiveProgressRecord[]
}) => {
  const { t } = useTranslation('settings')
  if (records.length === 0) return <EmptyState>{t('notifications.live.empty')}</EmptyState>
  return (
    <RowList label={t('notifications.live.now')}>
      {records.map((record) => {
        const name = liveProgressName(record, t)
        const pending = pendingId === record.id
        return (
          <Row
            key={record.id}
            subtitle={liveProgressStanding(record, t)}
            // Stop sits in the row, so the row itself is not a link: the work's name is.
            title={<Link className="hover:underline" to={record.path}>{name}</Link>}
            trailing={(
              <button
                aria-label={t('notifications.live.stopLabel', { name })}
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={pending}
                onClick={() => onStop(record.id)}
                type="button"
              >
                {pending ? t('notifications.live.stopping') : t('notifications.live.stop')}
              </button>
            )}
          />
        )
      })}
    </RowList>
  )
}

/**
 * Your settings › Notifications › Live progress: whether agents may show it on
 * this person's phones, and what is there now, each with Stop. It is started by
 * asking an agent, so the words say how.
 */
export const LiveProgressSection = ({ allowed, onAllow, pushEnabled }: {
  allowed: boolean
  onAllow: (next: boolean) => void
  pushEnabled: boolean
}) => {
  // The built-in board columns have their names in `projects`.
  const { t } = useTranslation(['settings', 'projects'])
  const root = useRef<HTMLDivElement>(null)
  const query = useLiveProgress()
  const records = query.data ?? []
  const stop = useStopLiveProgress()
  useLiveProgressSiteAgent(root, records, (id) => stop.mutateAsync({ id }))

  return (
    <div data-testid="live-progress-settings" ref={root}>
      <SettingsGroup description={t('notifications.live.description')} title={t('notifications.live.title')}>
        <SettingsRow
          description={t('notifications.live.allowDescription')}
          layout="compact-action"
          title={t('notifications.live.allow')}
        >
          <Switch
            checked={allowed}
            disabled={!pushEnabled}
            label={t('notifications.live.allow')}
            onChange={onAllow}
          />
        </SettingsRow>
        <div className="settings-group-inset">
          <QueryState
            className="py-4"
            errorLabel={t('notifications.live.loadFailed')}
            loadingLabel={t('notifications.live.loading')}
            query={query}
          >
            {() => (
              <LiveProgressList
                onStop={(id) => stop.mutate({ id })}
                pendingId={stop.isPending ? stop.variables?.id ?? null : null}
                records={records}
              />
            )}
          </QueryState>
        </div>
        {stop.error ? (
          <div className="settings-group-feedback">
            <FeedbackBanner
              feedback={{ kind: 'error', message: formErrorMessage(stop.error, t('notifications.live.stopFailed')) }}
            />
          </div>
        ) : null}
      </SettingsGroup>
    </div>
  )
}
