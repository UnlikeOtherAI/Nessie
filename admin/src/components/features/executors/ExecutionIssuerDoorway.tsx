import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ExecutorRecordResponseSchema } from '@nessie/schemas'
import { T3ExecutionEnrollmentIdSchema, type T3ExecutionIssuerEnrollmentInput } from '@nessie/schemas/t3-session/execution-issuer'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTeams } from '../../../facades/projects/hooks'
import { useT3ExecutionIssuer } from '../../../facades/executors/t3-session/use-execution-issuer'
import { executorKeys } from '../../../facades/executors/keys'
import { runInAdmittedTeamContent } from '../../../lib/team-content-context'
import { useNow } from '../../../hooks/useNow'
import { Dialog } from '../../shared/Dialog'
import { QueryState } from '../../shared/QueryState'
import { DataTable } from '../../shared/DataTable'
import { FormError } from '../../shared/FormActions'
import { ExecutionIssuerReviewFlow } from './ExecutionIssuerReviewFlow'

export const useExecutionPanel = ({ executorId, enrollmentId, signal, onSelect }: {
  executorId: string; enrollmentId?: string; signal: AbortSignal; onSelect: (id: string) => void
}) => {
  const { t, i18n } = useTranslation('executors')
  const now = useNow(1_000)
  const api = useApiClient()
  const context = useTeamContentContext()
  const { me } = useAuthSession()
  const teams = useTeams()
  const facade = useT3ExecutionIssuer(executorId, signal, enrollmentId)
  const computer = useQuery({ queryKey: executorKeys.executionIssuer(context.generation, executorId, 'computer'),
    enabled: context.key !== null, retry: false, gcTime: 0, placeholderData: undefined,
    queryFn: () => runInAdmittedTeamContent(context, () =>
      api.get(`/api/v1/executors/${encodeURIComponent(executorId)}`, ExecutorRecordResponseSchema)) })
  const attempts = useRef(new Map<string, { input: T3ExecutionIssuerEnrollmentInput; expiresAt: number }>())
  const requestInFlight = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const request = (offerId: string) => {
    if (requestInFlight.current || facade.offers.isError) return
    const offer = facade.offers.data?.find(row => row.offerId === offerId)
    const requestedAt = Date.now()
    if (!offer) return
    const expiresAt = Date.parse(offer.expiresAt)
    if (expiresAt <= requestedAt) return
    // A live offer can disappear from discovery after an uncertain response.
    for (const [id, attempt] of attempts.current) {
      if (attempt.expiresAt <= requestedAt) attempts.current.delete(id)
    }
    const input = attempts.current.get(offerId)?.input ?? { offerId, requestId: crypto.randomUUID() }
    attempts.current.set(offerId, { input, expiresAt })
    requestInFlight.current = true
    setError(null)
    facade.request.mutate(input, { onSuccess: row => onSelect(row.enrollmentId),
      onError: () => setError(t('retainedImport.requestFailed')),
      onSettled: () => { requestInFlight.current = false } })
  }
  const team = (!teams.isError && teams.data?.find(team => team.id === me?.context.teamId)?.name)
    || t('retainedImport.currentTeam')
  return { t, i18n, now, computer, team, facade, request, error }
}

const EnrollmentPanel = ({ executorId, enrollmentId, signal, onSelect, onClose }: {
  executorId: string; enrollmentId?: string; signal: AbortSignal
  onSelect: (id: string) => void; onClose: () => void
}) => {
  const { t, i18n, now, computer, team, facade, request, error } =
    useExecutionPanel({ executorId, enrollmentId, signal, onSelect })
  if (computer.data && !computer.isError && enrollmentId) return <ExecutionIssuerReviewFlow
    facade={facade} enrollmentId={enrollmentId} computer={computer.data.label}
    team={team} onClose={onClose} />
  return <Dialog open title={t('executionIssuer.title')} dismissDisabled={facade.request.isPending} onClose={onClose}>
    <div data-nessie-private="human-approval" data-testid="execution-issuer-list" className="grid gap-4">
      <p>{t('executionIssuer.explanation')}</p>
      <QueryState query={computer} loadingLabel={t('executionIssuer.loading')} errorLabel={t('executionIssuer.unavailable')}>
        {() => <>
          <p>{computer.data?.label}</p>
          <QueryState query={facade.offers} loadingLabel={t('executionIssuer.loading')}
            errorLabel={t('executionIssuer.unavailable')}>
            {() => <DataTable rows={facade.offers.data ?? []} rowKey={row => row.offerId} expandable={false}
              label={t('executionIssuer.candidates')} empty={<p>{t('executionIssuer.empty')}</p>}
              columns={[{ key: 'candidate', header: t('executionIssuer.candidates'), render: row => <span>
                <span className="block">{t('executionIssuer.candidate')}</span>
                <span className="block text-sm">{new Intl.DateTimeFormat(i18n.language,
                  { dateStyle: 'short', timeStyle: 'short' }).format(new Date(row.expiresAt))}</span>
              </span> }, { key: 'action', header: t('catalog.actions'), render: row => <button type="button"
                className="admin-button admin-button-secondary" disabled={facade.request.isPending || Date.parse(row.expiresAt) <= now}
                onClick={() => request(row.offerId)}>{t('executionIssuer.request')}</button> }]} />}
          </QueryState>
          <QueryState query={facade.enrollments} loadingLabel={t('executionIssuer.loading')}
            errorLabel={t('executionIssuer.unavailable')}>
            {() => <DataTable rows={facade.enrollments.data ?? []} rowKey={row => row.enrollmentId} expandable={false}
              label={t('executionIssuer.permissions')} empty={<p>{t('executionIssuer.noPermissions')}</p>}
              columns={[{ key: 'status', header: t('sessions.status'), render: row =>
                <span data-execution-enrollment={row.enrollmentId}>{t(`executionIssuer.status.${row.status}`)}</span> },
              { key: 'expires', header: t('retainedImport.expires'), render: row =>
                new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' })
                  .format(new Date(row.expiresAt)) }]}
              onRowClick={row => onSelect(row.enrollmentId)} rowActionLabel={() => t('executionIssuer.review')} />}
          </QueryState>
        </>}
      </QueryState>
      <FormError>{error}</FormError>
    </div>
  </Dialog>
}

const EnrollmentScope = (props: Omit<Parameters<typeof EnrollmentPanel>[0], 'signal'>) => {
  const [signal, setSignal] = useState<AbortSignal | null>(null)
  useLayoutEffect(() => {
    const lifetime = new AbortController()
    setSignal(lifetime.signal)
    return () => lifetime.abort()
  }, [])
  return signal && !signal.aborted ? <EnrollmentPanel {...props} signal={signal} /> : null
}

/** Existing Computer → Sessions home. URL state restores the exact review;
 * no new navigation surface, browser authority or persisted approval copy.
 */
export const useExecutionDoorway = () => {
  const { t } = useTranslation('executors')
  const context = useTeamContentContext()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const id = params.get('executionEnrollment')
  const invalid = params.getAll('executionEnrollment').length > 1
    || (id !== null && !T3ExecutionEnrollmentIdSchema.safeParse(id).success)
  const open = params.get('executionKeys') === '1' || id !== null
  const select = (value?: string, close = false) => setParams(previous => {
    const next = new URLSearchParams(previous)
    next.delete('executionEnrollment'); next.delete('executionKeys')
    if (!close) { next.delete('retainedEnrollment'); next.delete('retainedGrant') }
    if (!close) next.set('executionKeys', '1')
    if (value) next.set('executionEnrollment', value)
    return next
  }, { replace: true, state: location.state })
  return { t, context, id, invalid, open, select }
}

export const ExecutionIssuerDoorway = ({ executorId, windows }: { executorId: string; windows?: boolean }) => {
  const { t, context, id, invalid, open, select } = useExecutionDoorway()
  if (windows === false && !open) return null
  return <div data-nessie-private="human-approval">
    <button type="button" className="admin-button admin-button-secondary" onClick={() => select()}>
      {t('executionIssuer.doorway')}</button>
    {open && invalid ? <Dialog open title={t('executionIssuer.title')} onClose={() => select(undefined, true)}>
      <p>{t('executionIssuer.invalidReview')}</p></Dialog> : null}
    {open && !invalid && context.key !== null ? <EnrollmentScope
      key={`${context.generation}:${executorId}:${id ?? 'list'}`} executorId={executorId} enrollmentId={id ?? undefined}
      onSelect={select} onClose={() => select(undefined, true)} /> : null}
  </div>
}

export default ExecutionIssuerDoorway
