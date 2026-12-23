import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AlertRow } from '../../components/shared/AlertRow'
import {
  navigateToAlert, useAlertEvents, useAlerts, useMarkAlertsRead, type UserAlertRecord,
} from '../../facades/alerts/hooks'
import { FAMILY_SETUP_PATH } from '../../lib/family-sign-up'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { notifyMutationError } from '../../providers/ToastProvider'
import { useSetupProgress } from '../setup/doorway'
import { HomeCard } from './HomeCard'
import { useRulesNotice } from './useRulesNotice'

/** The most unread alerts read for the card; past the rows shown, "Show all" opens the rest. */
const FOR_YOU_READ = 20

/**
 * For you: what waits on this person, and nothing else. An unread alert
 * (a mention, a helper asking to be allowed something, a concern about a
 * child, a connection that stopped), the setup steps still to do, and, for a
 * child, that parents set rules for helpers. Each row carries its one action.
 * The alerts are the work bell's own (`GET /api/v1/messaging/alerts`), drawn
 * by its row and opened by its links, which the family gate turns into family
 * addresses. With nothing waiting the card is not there.
 */
export const ForYouCard = ({ helperChannelIds, limit }: {
  /** The person's chats with helpers, where rules written for them apply. */
  helperChannelIds: readonly string[]
  limit: number
}) => {
  const { t } = useTranslation('family-home')
  const openRoute = useOpenRoute()
  const alerts = useAlerts({ limit: FOR_YOU_READ, unreadOnly: true })
  const markRead = useMarkAlertsRead()
  const setup = useSetupProgress()
  const rules = useRulesNotice(helperChannelIds)
  const [all, setAll] = useState(false)
  useAlertEvents()

  const waiting = (alerts.data ?? []).filter((alert) => alert.readAt === null)
  const setupWaits = !setup.isPending && !setup.isError && !setup.finished
  const count = waiting.length + (setupWaits ? 1 : 0) + (rules.shown ? 1 : 0)
  const failed = alerts.isError && !alerts.data
  if (!failed && count === 0) return null

  // A family has jobs, not assigned work: its own words for the two alerts about them.
  const describe = (alert: UserAlertRecord): string | null => {
    if (alert.kind === 'task_assigned') {
      return alert.actorDisplayName ? t('forYou.jobFrom', { name: alert.actorDisplayName }) : t('forYou.job')
    }
    return alert.kind === 'task_due' && alert.taskId ? t('forYou.jobDue') : null
  }
  const open = (alert: UserAlertRecord) => {
    markRead.mutate({ ids: [alert.id] }, { onError: () => notifyMutationError(t('forYou.readFailed')) })
    navigateToAlert(openRoute, alert)
  }
  // The fixed rows come first; alerts fill what is left of the card.
  const room = Math.max(1, limit - (setupWaits ? 1 : 0) - (rules.shown ? 1 : 0))
  const shown = all ? waiting : waiting.slice(0, room)

  return (
    <HomeCard
      action={count > 1 ? <span className="fhome-count" data-testid="fhome-for-you-count">{count}</span> : undefined}
      className="fhome-for-you"
      failed={failed}
      onRetry={() => void alerts.refetch()}
      testId="fhome-for-you"
      title={t('forYou.title')}
    >
      <ul className="fhome-rows">
        {rules.shown ? (
          <li className="fhome-waiting" data-testid="fhome-rules">
            <span className="fhome-waiting-text">{t('rules.line')}</span>
            <button className="fhome-read" data-testid="fhome-rules-dismiss" onClick={rules.dismiss} type="button">
              {t('rules.dismiss')}
            </button>
          </li>
        ) : null}
        {setupWaits ? (
          <li className="fhome-waiting" data-testid="fhome-setup">
            <span className="fhome-waiting-text">{t('forYou.setup')}</span>
            <button className="fhome-read" data-testid="family-setup-doorway"
              onClick={() => void openRoute(FAMILY_SETUP_PATH)} type="button">
              {t('forYou.finish')}
            </button>
          </li>
        ) : null}
        {shown.map((alert) => (
          <li data-testid="fhome-alert" key={alert.id}>
            <AlertRow alert={alert} className="fhome-alert" describe={describe} onOpen={() => open(alert)} />
          </li>
        ))}
      </ul>
      {waiting.length > shown.length ? (
        <button className="fhome-line-button" data-testid="fhome-for-you-all" onClick={() => setAll(true)} type="button">
          {t('forYou.more', { count: waiting.length - shown.length })}
        </button>
      ) : null}
    </HomeCard>
  )
}
