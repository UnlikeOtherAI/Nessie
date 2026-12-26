import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FamButton, FamLink, FamNotice, FamWarning } from '@nessie/family-ui'

import { AlertRow } from '../../components/shared/AlertRow'
import {
  navigateToAlert, useAlertEvents, useAlerts, useMarkAlertsRead, type UserAlertRecord,
} from '../../facades/alerts/hooks'
import { FAMILY_SETUP_PATH } from '../../lib/family-sign-up'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { notifyMutationError } from '../../providers/ToastProvider'
import { useClashWords } from '../calendar/clash-words'
import { useSetupProgress } from '../setup/doorway'
import { HomeCard } from './HomeCard'
import { useFamilyDay } from './useFamilyDay'
import { useRulesNotice } from './useRulesNotice'

/** The most unread alerts read for the card; past the rows shown, "Show all" opens the rest. */
const FOR_YOU_READ = 20

/**
 * For you: what waits on this person, and nothing else, so it needs no
 * heading. For a grown-up, two things at once today. An unread alert
 * (a mention, a helper asking to be allowed something, a concern about a
 * child, a connection that stopped), the setup steps still to do, and, for a
 * child, that parents set rules for helpers. Each row carries its one action.
 * The alerts are the work bell's own (`GET /api/v1/messaging/alerts`), drawn
 * by its row and opened by its links, which the family gate turns into family
 * addresses. With nothing waiting the card is not there.
 */
export const ForYouCard = ({ clashes: saysClashes, helperChannelIds, limit, now }: {
  /** Say what overlaps in the family's day: a grown-up's to sort out. */
  clashes: boolean
  /** The person's chats with helpers, where rules written for them apply. */
  helperChannelIds: readonly string[]
  limit: number
  now: Date
}) => {
  const { t } = useTranslation('family-home')
  const { me } = useAuthSession()
  const day = useFamilyDay(now)
  const words = useClashWords({ child: false, people: day.people, selfId: me?.user.id ?? null, time: day.time })
  const lines = saysClashes ? words.sentences(day.today.entries.filter((entry) => entry.end > now)) : []
  const openRoute = useOpenRoute()
  const alerts = useAlerts({ limit: FOR_YOU_READ, unreadOnly: true })
  const markRead = useMarkAlertsRead()
  const setup = useSetupProgress()
  const rules = useRulesNotice(helperChannelIds)
  const [all, setAll] = useState(false)
  useAlertEvents()

  const waiting = (alerts.data ?? []).filter((alert) => alert.readAt === null)
  const setupWaits = !setup.isPending && !setup.isError && !setup.finished
  const count = lines.length + waiting.length + (setupWaits ? 1 : 0) + (rules.shown ? 1 : 0)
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
      className="fhome-for-you"
      failed={failed}
      onRetry={() => void alerts.refetch()}
      testId="fhome-for-you"
    >
      <ul aria-label={t('forYou.title')} className="fhome-waiting">
        {lines.map((line) => (
          <li data-testid="fhome-clash" key={line}>
            <FamNotice action={(
              <FamButton onClick={() => void openRoute('/family/calendar')} size="compact" tone="strong">
                {t('lists.open')}
              </FamButton>
            )} icon={<FamWarning />} tone="alert">{line}</FamNotice>
          </li>
        ))}
        {rules.shown ? (
          <li data-testid="fhome-rules">
            <FamNotice action={(
              <FamButton data-testid="fhome-rules-dismiss" onClick={rules.dismiss} size="compact" tone="strong">
                {t('rules.dismiss')}
              </FamButton>
            )}>{t('rules.line')}</FamNotice>
          </li>
        ) : null}
        {setupWaits ? (
          <li data-testid="fhome-setup">
            <FamNotice action={(
              <FamButton data-testid="family-setup-doorway" onClick={() => void openRoute(FAMILY_SETUP_PATH)}
                size="compact" tone="strong">
                {t('forYou.finish')}
              </FamButton>
            )}>{t('forYou.setup')}</FamNotice>
          </li>
        ) : null}
        {shown.map((alert) => (
          <li className="fam-notice" data-testid="fhome-alert" key={alert.id}>
            <AlertRow alert={alert} className="fhome-alert" describe={describe} onOpen={() => open(alert)} />
          </li>
        ))}
      </ul>
      {waiting.length > shown.length ? (
        <p className="fhome-after">
          <FamLink data-testid="fhome-for-you-all" onClick={() => setAll(true)}>
            {t('forYou.more', { count: waiting.length - shown.length })}
          </FamLink>
        </p>
      ) : null}
    </HomeCard>
  )
}
