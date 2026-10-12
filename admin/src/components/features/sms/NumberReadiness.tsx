import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { Section } from '../../shared/PageBody'
import { useSmsAction } from '../../../facades/sms/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { SmsError, SmsStatus } from './SmsPage'

type Team = { id: string; name: string }
const unsettled = ['pending', 'dispatching', 'uncertain', 'reserved', 'awaiting_payment',
  'acquisition_billing_pending', 'released_billing_pending', 'payment_cancellation_pending']

/** A number just acquired, never given a team or set up: what the setup automation may act on. */
export const smsNumberIsNew = (number: SmsNumber) =>
  number.status === 'setup' && !number.routingReady && !number.teamId

/**
 * After acquisition nothing is left to decide when the organisation has one team: the number is assigned to it
 * through the same settings route the form uses, then messaging is set up through the routing route. With
 * several teams the person answers "Which team will use this number?" first. A failure leaves the buttons as
 * retries. The page keys this component by team, so each step starts from the number's current revision.
 */
export const useNumberSetup = (number: SmsNumber, teams: Team[]) => {
  const action = useSmsAction()
  const [routingKey] = useState(() => crypto.randomUUID())
  // Progress follows the request's own promise. A step started from a mount effect would otherwise lose its
  // settled state when a development StrictMode remount detaches the mutation observer.
  const [pending, setPending] = useState<'team' | 'routing' | null>(null)
  const [error, setError] = useState<string>()
  const request = useRef(action.mutateAsync)
  request.current = action.mutateAsync
  const busy = pending !== null || Boolean(number.operation && unsettled.includes(number.operation.state))
  const run = (step: 'team' | 'routing', path: string, body: unknown) => {
    setPending(step)
    setError(undefined)
    void Promise.resolve().then(() => request.current({ path, body }))
      .catch((cause: unknown) => setError(formErrorMessage(cause, cause instanceof Error ? cause.message : '')))
      .finally(() => setPending(null))
  }
  const assign = (teamId: string) => run('team', 'numbers/' + number.id + '/settings',
    { name: number.name, description: number.description, teamId, revision: number.revision })
  const route = () => run('routing', 'numbers/' + number.id + '/routing',
    { revision: number.revision, idempotencyKey: routingKey })
  const started = useRef(false)
  const onlyTeam = teams.length === 1 ? teams[0]?.id : undefined
  const canRoute = number.canManage && Boolean(number.teamId) && !number.routingReady
    && !['unacquired', 'released'].includes(number.status) && number.operation?.kind !== 'routing'
  useEffect(() => {
    if (started.current || busy || !number.canManage) return
    if (smsNumberIsNew(number) && onlyTeam) { started.current = true; assign(onlyTeam) }
    else if (canRoute) { started.current = true; route() }
    // Each step runs once per mount; the page remounts this when the team changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, canRoute, onlyTeam])
  return { assign, route, busy, pending, error }
}

export const NumberTeamQuestion = ({ teams, setup }: { teams: Team[]; setup: ReturnType<typeof useNumberSetup> }) => {
  const { t } = useTranslation('sms')
  const [teamId, setTeamId] = useState('')
  return <Section title={t('whichTeam')} description={t('whichTeamExplanation')}>
    <FormField label={t('assignedTeam')}><Select value={teamId} onChange={(event) => setTeamId(event.target.value)}>
      <option value="">{t('selectTeam')}</option>
      {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
    </Select></FormField>
    <div><button type="button" className="admin-button admin-button-primary" disabled={!teamId || setup.busy}
      onClick={() => setup.assign(teamId)}>{t('useThisTeam')}</button></div>
  </Section>
}

export const NumberReadiness = ({ number, setup, onChooseTeam }: {
  number: SmsNumber; setup: ReturnType<typeof useNumberSetup>; onChooseTeam?: () => void
}) => {
  const { t } = useTranslation('sms')
  const items = [['team', Boolean(number.teamId)], ['routing', number.routingReady],
    ['registration', number.registrationReady]] as const
  return <Section title={t('readiness')}>
    {setup.pending && <p role="status" className="text-sm">{t(setup.pending === 'team' ? 'assigningTeam' : 'settingUpMessaging')}</p>}
    {items.map(([item, ready]) => <div key={item} className="grid gap-2">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <span className="min-w-0">{t(`readinessItems.${item}`)}</span><SmsStatus status={ready ? 'ready' : 'setup'} />
      </div>
      {!ready && item === 'team' && number.canManage && onChooseTeam && <div><button type="button"
        className="admin-button admin-button-secondary" onClick={onChooseTeam}>{t('chooseTeam')}</button></div>}
      {!ready && item === 'routing' && number.teamId && number.status !== 'unacquired' && !setup.pending
        && <div><button type="button" className="admin-button admin-button-primary"
          disabled={!number.canManage || setup.busy} onClick={setup.route}>{t('setUpMessaging')}</button></div>}
      {!ready && item === 'registration' && <p className="text-sm">{t('registrationUnverified')}</p>}
    </div>)}
    <SmsError error={setup.error} />
  </Section>
}
