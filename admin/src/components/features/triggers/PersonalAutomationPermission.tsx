import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAgentAvailability } from '../../../facades/agents/hooks'
import { usePersonalAutomationAuthorization, useSetPersonalAutomationAuthorization }
  from '../../../facades/triggers/personal-inference'
import { Notice } from '../../primitives/Notice'
import { SwitchRow } from '../../shared/SwitchRow'

/**
 * Whether a private scheduled task may run on the owner's ChatGPT plan, as one
 * switch on the task's own screen (agent Schedule rows open this same screen).
 *
 * The plan also needs the computer's own agreement. Pressed while that is
 * missing, the switch waits for it — the status reads itself again until the
 * computer agrees — and then makes the grant, so the person is asked here once.
 */
export function usePersonalPermission(agentId: string | null, triggerId: string) {
  const { t } = useTranslation('triggers')
  const permission = usePersonalAutomationAuthorization(triggerId, true)
  const setPermission = useSetPersonalAutomationAuthorization(triggerId)
  const availability = useAgentAvailability(agentId ?? undefined)
  const [waitingToAllow, setWaitingToAllow] = useState(false)
  const [error, setError] = useState(false)
  const state = permission.data
  const { mutateAsync, isPending } = setPermission
  const { refetch } = permission
  const ready = state?.status === 'needs_authorization' && state.canAuthorize && !permission.isError
  const revision = state?.revision
  useEffect(() => {
    if (!waitingToAllow || !ready || revision === undefined) return
    // The computer agreed while the person waited: their press completes now.
    setWaitingToAllow(false)
    mutateAsync({ authorize: true, expectedRevision: revision }).catch(() => {
      setError(true)
      void refetch()
    })
  }, [mutateAsync, ready, refetch, revision, waitingToAllow])
  if (!state?.eligible || !state.usesChatgpt && !state.canRevoke) return null
  const change = async (authorize: boolean) => {
    setError(false)
    try { await mutateAsync({ authorize, expectedRevision: state.revision }) } catch {
      setError(true)
      await refetch()
    }
  }
  const status = permission.isError ? 'source_unavailable' : state.status
  const waiting = waitingToAllow && status === 'local_consent_required'
  // A grant kept while its source is away resumes with it, so it still reads as on.
  const kept = state.canRevoke && (status === 'source_unavailable' || status === 'not_connected')
  // A press being saved already shows where it is going.
  const saving = isPending ? setPermission.variables?.authorize : undefined
  const checked = saving ?? (status === 'authorized' || waiting || kept)
  const canTurnOn = status === 'local_consent_required' || (state.canAuthorize && !permission.isError)
  const onChange = (on: boolean) => {
    setError(false)
    if (on && status === 'local_consent_required') setWaitingToAllow(true)
    else if (!on && waiting) setWaitingToAllow(false)
    else void change(on)
  }
  const inference = availability.data?.inference?.provider === 'executor/chatgpt' ? availability.data.inference : null
  return { t, isPending, checked, waiting, state, canTurnOn, onChange, inference, status, error }
}

export const PersonalAutomationPermission = ({ agentId, agentName, triggerId }: {
  agentId: string | null
  agentName?: string
  triggerId: string
}) => {
  const permission = usePersonalPermission(agentId, triggerId)
  if (!permission) return null
  const { t, isPending, checked, waiting, state, canTurnOn, onChange, inference, status, error } = permission
  return (
    <section className="grid gap-2" data-testid="personal-automation-permission" aria-busy={isPending}>
      <SwitchRow checked={checked} description={t('personal.description')}
        disabled={isPending || (checked ? !waiting && !state.canRevoke : !canTurnOn)}
        label={agentName ? t('personal.label', { name: agentName }) : t('personal.labelNoName')}
        onChange={onChange} />
      {waiting ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {inference ? t('personal.waiting', { computer: inference.computerLabel }) : t('personal.waitingNoName')}
        </p>
      ) : status === 'source_unavailable' || status === 'not_connected' ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {t(`personal.status.${status}`)}{' '}
          <Link className="text-[color:var(--lnk)] underline"
            to={inference?.executorId ? `/admin/computers/${inference.executorId}` : '/admin/personal/computers'}>
            {t('personal.openComputer')}
          </Link>
        </p>
      ) : null}
      {error ? <Notice tone="danger" role="alert">{t('personal.error')}</Notice> : null}
    </section>
  )
}
