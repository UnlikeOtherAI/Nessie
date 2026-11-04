import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { COMMS_SERVICE_LIMITS, type CommsEndpoint, type CommsEndpointServiceRecord } from '@nessie/schemas'

import { QueryState } from '../../../shared/QueryState'
import { useCommsEndpointAgents } from '../../../../facades/comms/agents'
import { useCommsGrants } from '../../../../facades/comms/management'
import { useCommsEndpointServices } from '../../../../facades/comms/services'
import { ServiceDialog } from './ServiceDialog'
import { ServiceRow } from './ServiceRow'
import { useAuthSession } from '../../../../providers/auth-session-context'

/**
 * The jobs this channel's agent may do for a customer
 * (docs/standards/clients-services.md → "Admin surface"): one row per
 * service, one form to add or change one. The same section on every channel
 * page and on the website chat's page; only the channel's managers, and
 * organisation owners and admins, see it.
 */
export const ChannelServicesSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const enabled = endpoint.canManageAgents
  const services = useCommsEndpointServices(endpoint.id, enabled)
  const agents = useCommsEndpointAgents(endpoint.id, enabled)
  const grants = useCommsGrants(endpoint.id, enabled)
  const { me } = useAuthSession()
  // An organisation owner or admin without the channel's manager grant may set services up, but every
  // request then waits for a manager's Approve: the server refuses `automatic` from them.
  const canRunAutomatically = (grants.data?.grants ?? [])
    .some((grant) => grant.userId === me?.user.id && grant.role === 'manager')
  // `undefined` is closed; `null` is a new service.
  const [editing, setEditing] = useState<CommsEndpointServiceRecord | null | undefined>(undefined)
  if (!enabled) return null
  const rows = services.data?.services ?? []
  const noAgent = agents.isSuccess && agents.data.agents.length === 0
  return (
    <section aria-labelledby="comms-channel-services" className="space-y-2 border-t border-[color:var(--sep)] py-4"
      data-testid="channel-services">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-services">
          {t('services.title')}
        </h3>
        <button className="admin-button admin-button-secondary admin-button-compact"
          disabled={!services.isSuccess || rows.length >= COMMS_SERVICE_LIMITS.servicesPerEndpoint}
          onClick={() => setEditing(null)} type="button">
          {t('services.add')}
        </button>
      </div>
      <p className="text-sm text-[color:var(--tx3)]">{t('services.intro')}</p>
      {endpoint.provider === 'web' ? <p className="text-sm text-[color:var(--tx3)]">{t('services.webNote')}</p> : null}
      {noAgent ? <p className="text-sm text-[color:var(--warning-text)]">{t('services.noAgent')}</p> : null}
      <QueryState errorLabel={t('services.error')} loadingLabel={t('services.loading')} query={services}>
        {() => rows.length === 0 ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('services.empty')}</p>
        ) : (
          <ul aria-label={t('services.title')} className="divide-y divide-[color:var(--sep)]">
            {rows.map((service) => (
              <ServiceRow endpointId={endpoint.id} key={service.id} onEdit={() => setEditing(service)}
                provider={endpoint.provider} service={service} />
            ))}
          </ul>
        )}
      </QueryState>
      {editing !== undefined ? (
        <ServiceDialog canRunAutomatically={canRunAutomatically} endpoint={endpoint} key={editing?.id ?? 'new'}
          onClose={() => setEditing(undefined)} service={editing} />
      ) : null}
    </section>
  )
}
