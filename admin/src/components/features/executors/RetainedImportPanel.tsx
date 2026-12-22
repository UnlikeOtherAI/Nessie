import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import { ExecutorRecordResponseSchema, type RetainedIssuerReview } from '@nessie/schemas'
import { useApiClient } from '../../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useTeams } from '../../../facades/projects/hooks'
import { useRetainedImport } from '../../../facades/executors/retained-import'
import type { RetainedIssuerEnrollmentInput } from '../../../facades/executors/retained-import-transport'
import { executorKeys } from '../../../facades/executors/keys'
import { DataTable } from '../../shared/DataTable'
import { QueryState } from '../../shared/QueryState'
import { FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { RetainedEnrollmentReview } from './RetainedEnrollmentReview'
import { RetainedGrantReview } from './RetainedGrantReview'

export const retainedImportErrorKey = (error: unknown) => error instanceof ApiClientError && error.status === 403
  ? 'retainedImport.denied' : 'retainedImport.unavailable'

export const useRetainedPanel = (executorId: string) => {
  const { t } = useTranslation('executors')
  const api = useApiClient()
  const context = useTeamContentContext()
  const { me } = useAuthSession()
  const teams = useTeams()
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const invalidReview = params.getAll('retainedEnrollment').length > 1 || params.getAll('retainedGrant').length > 1
    || (params.has('retainedEnrollment') && params.has('retainedGrant'))
  const enrollmentId = invalidReview ? undefined : params.get('retainedEnrollment') ?? undefined
  const grantId = invalidReview ? undefined : params.get('retainedGrant') ?? undefined
  const facade = useRetainedImport(executorId, enrollmentId, grantId)
  const busy = facade.requestIssuer.isPending || facade.requestImport.isPending || facade.revokeIssuer.isPending
    || facade.revokeGrant.isPending || facade.verification.isPending || facade.approve.isPending
  const computer = useQuery({ queryKey: executorKeys.retainedRead(context.generation, executorId, 'computer'),
    queryFn: () => api.get(`/api/v1/executors/${encodeURIComponent(executorId)}`, ExecutorRecordResponseSchema),
    gcTime: 0, retry: false, placeholderData: undefined })
  const attempts = useRef(new Map<string, RetainedIssuerEnrollmentInput>())
  const [error, setError] = useState<string | null>(null)
  const select = (kind?: 'issuer' | 'grant', id?: string) => setParams(previous => {
    const next = new URLSearchParams(previous)
    next.delete('retainedEnrollment'); next.delete('retainedGrant')
    if (kind && id) next.set(kind === 'issuer' ? 'retainedEnrollment' : 'retainedGrant', id)
    return next
  }, { replace: true, state: location.state })
  const request = (offerId: string) => {
    const input = attempts.current.get(offerId) ?? { offerId, requestId: crypto.randomUUID() }
    attempts.current.set(offerId, input)
    setError(null)
    facade.requestIssuer.mutate(input, { onSuccess: result => {
      attempts.current.delete(offerId)
      select('issuer', result.enrollmentId)
    },
      onError: cause => setError(t(cause instanceof ApiClientError && cause.status === 403
        ? 'retainedImport.denied' : 'retainedImport.requestFailed')) })
  }
  const display = {
    computer: computer.data?.label ?? '',
    recipient: me?.user.displayName ?? me?.user.email ?? t('retainedImport.currentRecipient'),
    team: (!teams.isError && teams.data?.find(team => team.id === me?.context.teamId)?.name) || t('retainedImport.currentTeam'),
  }
  return { t, computer, busy, facade, request, select, error, invalidReview, enrollmentId, grantId, display }
}

export const RetainedImportPanel = ({ executorId }: { executorId: string }) => {
  const { t, computer, busy, facade, request, select, error, invalidReview, enrollmentId, grantId, display } =
    useRetainedPanel(executorId)
  const label = (environmentId: string) => <span>
    <span className="block">{t('retainedImport.sourceFallback')}</span>
    <span className="block break-all text-xs text-[color:var(--tx3)]">{environmentId}</span>
  </span>
  return <Section title={t('retainedImport.title')}>
    <div className="grid gap-4" data-retained-import={executorId} data-retained-import-busy={busy ? 'true' : 'false'}>
      <QueryState query={computer} loadingLabel={t('retainedImport.loading')}
        errorLabel={t(retainedImportErrorKey(computer.error))}>
        {() => <>
          <p className="text-sm">{display.computer}</p>
          <QueryState query={facade.issuers} loadingLabel={t('retainedImport.loading')}
            errorLabel={t(retainedImportErrorKey(facade.issuers.error))}>
            {() => <>
              {facade.issuers.data?.offers.length ? <DataTable expandable={false}
                label={t('retainedImport.source')} rows={facade.issuers.data.offers} rowKey={offer => offer.offerId}
                columns={[{ key: 'source', header: t('retainedImport.source'), render: offer => label(offer.environmentId) },
                  { key: 'request', header: t('catalog.actions'), render: offer => <button type="button"
                    className="admin-button admin-button-secondary" disabled={facade.requestIssuer.isPending}
                    onClick={() => request(offer.offerId)}>{t('retainedImport.prepare')}</button> }]} /> : null}
              <DataTable<RetainedIssuerReview> expandable={false} label={t('retainedImport.reviewAction')}
                rows={facade.issuers.data?.enrollments ?? []} rowKey={row => row.enrollmentId}
                empty={<p>{t('retainedImport.noPermissions')}</p>}
                columns={[{ key: 'source', header: t('retainedImport.source'), render: row => label(row.challenge.environmentId) },
                  { key: 'status', header: t('sessions.status'), render: row => t(`retainedImport.status.${row.status}`) }]}
                onRowClick={row => select('issuer', row.enrollmentId)} rowActionLabel={() => t('retainedImport.reviewAction')} />
              {!facade.issuers.data?.offers.length ? <p className="text-sm">{t('retainedImport.empty')}</p> : null}
            </>}
          </QueryState>
          <QueryState query={facade.grants} loadingLabel={t('retainedImport.loading')}
            errorLabel={t(retainedImportErrorKey(facade.grants.error))}>
            {() => facade.grants.data?.length ? <DataTable expandable={false} label={t('retainedImport.imports')}
              rows={facade.grants.data} rowKey={row => row.grantId}
              columns={[{ key: 'source', header: t('retainedImport.source'), render: row => label(row.challenge.environmentId) },
                { key: 'status', header: t('sessions.status'), render: row => t(`retainedImport.importStatus.${row.status}`) }]}
              onRowClick={row => select('grant', row.grantId)} rowActionLabel={() => t('retainedImport.reviewAction')} /> : null}
          </QueryState>
          <FormError>{error}</FormError>
          {invalidReview ? <FormError>{t('retainedImport.invalidReview')}</FormError> : null}
          {enrollmentId ? <RetainedEnrollmentReview key={enrollmentId} enrollmentId={enrollmentId} facade={facade}
            display={display} onClose={() => select()} onImport={id => select('grant', id)} /> : null}
          {grantId ? <RetainedGrantReview facade={facade} display={display} onClose={() => select()} /> : null}
        </>}
      </QueryState>
    </div>
  </Section>
}
