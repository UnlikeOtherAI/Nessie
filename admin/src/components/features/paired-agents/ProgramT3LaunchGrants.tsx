import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useProgramT3LaunchGrants } from '../../../facades/agent-access/t3-launch-grants'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { Card } from '../../shared/Card'
import { FormError } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { Select } from '../../shared/FormControls'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { SectionLabel } from '../../primitives/SectionLabel'

export function ProgramT3LaunchGrants({ credentialId, teamId }: { credentialId: string; teamId: string }) {
  const { t } = useTranslation('settings')
  const { choices, approve, revoke } = useProgramT3LaunchGrants(credentialId, teamId)
  const [routeKey, setRouteKey] = useState('')
  const [agentId, setAgentId] = useState('')
  const environments = choices.data?.environments ?? []
  const sponsors = choices.data?.sponsors ?? []
  const grants = choices.data?.grants ?? []
  const environment = environments.find(row => row.routeKey === routeKey)
  const sponsor = sponsors.find(row => row.id === agentId)
  const pending = approve.isPending || revoke.isPending
  const title = t('pairedAgents.t3Launch.title')
  const mutationError = approve.error ?? revoke.error
  return <Card as="section">
    <SectionLabel>{title}</SectionLabel>
    <p className="mt-2 text-sm text-[color:var(--tx3)]">{t('pairedAgents.t3Launch.description')}</p>
    <QueryState query={choices} isEmpty={false} loadingLabel={t('pairedAgents.loading')}
      emptyLabel={t('pairedAgents.t3Launch.empty')} errorLabel={t('pairedAgents.t3Launch.failed')}>
      {() => <div className="mt-3 grid gap-3">
        {grants.length ? <RowList label={title}>
          {grants.map(grant => <Row key={grant.id}
            title={environments.find(row => row.environmentId === grant.environmentId)?.label
              ?? t('pairedAgents.t3Launch.unavailable')}
            subtitle={sponsors.find(row => row.id === grant.agentId)?.name ?? t('pairedAgents.t3Launch.unavailable')}
            trailing={<button type="button" className="admin-button admin-button-secondary" disabled={pending}
              onClick={() => revoke.mutate(grant.id)}>{t('pairedAgents.t3Launch.revoke')}</button>} />)}
        </RowList> : null}
        {environments.length && sponsors.length ? <form className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={event => {
            event.preventDefault()
            if (environment && sponsor) approve.mutate({ routeKey, agentId, environmentId: environment.environmentId })
          }}>
          <FormField label={t('pairedAgents.t3Launch.environment')}>
            <Select value={routeKey} onChange={event => setRouteKey(event.target.value)}>
              <option value="">{t('pairedAgents.t3Launch.chooseEnvironment')}</option>
              {environments.map(row => <option key={row.routeKey} value={row.routeKey}>{row.label}</option>)}
            </Select>
          </FormField>
          <FormField label={t('pairedAgents.t3Launch.sponsor')}>
            <Select value={agentId} onChange={event => setAgentId(event.target.value)}>
              <option value="">{t('pairedAgents.t3Launch.chooseSponsor')}</option>
              {sponsors.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
            </Select>
          </FormField>
          <button type="submit" className="admin-button admin-button-primary" disabled={pending || !environment || !sponsor}>
            {t('pairedAgents.t3Launch.approve')}
          </button>
        </form> : <p className="text-sm text-[color:var(--tx3)]">{t('pairedAgents.t3Launch.empty')}</p>}
        {mutationError ? <FormError>
          {formErrorMessage(mutationError, t('pairedAgents.t3Launch.failed'))}
        </FormError> : null}
      </div>}
    </QueryState>
  </Card>
}
