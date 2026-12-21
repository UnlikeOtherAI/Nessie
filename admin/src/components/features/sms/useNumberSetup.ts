import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useSmsAction } from '../../../facades/sms/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import type { SmsNumber } from '../../../facades/sms/contracts'

export function useNumberSetup(number: SmsNumber, teams: { id: string; name: string }[]) {
  const { t } = useTranslation('sms')
  const { me } = useAuthSession()
  const action = useSmsAction()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const started = useRef<string | undefined>(undefined)
  const request = useRef(action.mutateAsync)
  request.current = action.mutateAsync
  const teamId = teams.find((team) => team.id === me?.context.teamId)?.id
  const needed = number.canManage && Boolean(teamId && (!number.teamId || number.teamId === teamId))
    && ['setup', 'active', 'paused'].includes(number.status)
    && (!number.teamId || number.smsCapable && !number.routingReady)
  const operation = number.operation?.kind === 'routing' ? number.operation : null
  const step = !number.teamId ? 'team' : operation ? 'resume:' + operation.id : 'routing'
  const run = () => {
    if (!needed || pending || (!number.teamId && !teamId)) return
    started.current = step
    setPending(true); setError(undefined)
    const input = !number.teamId
      ? { path: 'numbers/' + number.id + '/settings', body: {
        name: number.name, description: number.description, teamId, revision: number.revision } }
      : operation && operation.state !== 'failed'
        ? { path: 'operations/' + operation.id + '/resume' }
        : { path: 'numbers/' + number.id + '/routing', body: {
          revision: number.revision, idempotencyKey: crypto.randomUUID() } }
    void Promise.resolve().then(() => request.current(input))
      .catch((cause: unknown) => setError(smsErrorMessage(cause)?.message))
      .finally(() => setPending(false))
  }
  useEffect(() => {
    if (!needed || started.current === step || pending || operation?.state === 'dispatching') return
    run()
    // Each saved setup step starts once; request promises survive observer remounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed, step, pending, teamId, operation?.state])

  return { t, pending, error, run, needed }
}
