import { useTranslation } from 'react-i18next'
import { ClientsResponseModeSchema } from '@nessie/schemas'

import { isOrganizationAdminSession } from '../../../../facades/auth/hooks'
import { useCommsEndpoints } from '../../../../facades/comms/hooks'
import { useOptionalAuthSession } from '../../../../providers/AuthSessionProvider'
import { isMetaProvider, providerName } from '../../comms/provider-names'
import { fieldLabelClass } from '../trigger-config'
import { TriggerFieldError } from '../TriggerFieldParts'
import type { InternalEventFormProps } from './index'
import { InternalEventInstructionsField, instructionsOf, withInstructions } from './InternalEventInstructionsField'

/**
 * `clients.customer_message`'s form (docs/plans/2026-09-28-comms/event-triggers.md
 * §6): the Clients channel the agent answers — a connected Facebook or
 * Instagram channel the viewer manages, or any of the organisation's for an
 * owner or admin — how far it goes alone, and its standing instructions. The
 * channel page's Agents section writes the same trigger.
 */
export const ClientsCustomerMessageForm = ({ errors, onChange, values }: InternalEventFormProps) => {
  const { t } = useTranslation('triggers')
  const { t: tComms } = useTranslation('comms')
  const endpoints = useCommsEndpoints()
  // A render gate only: the install hook asks the server's own answer.
  const isOrganizationAdmin = isOrganizationAdminSession(useOptionalAuthSession()?.me ?? null)
  const endpointId = typeof values['endpointId'] === 'string' ? values['endpointId'] : ''
  const mode = values['mode'] === 'automatic' ? 'automatic' : 'suggest'
  const offered = (endpoints.data?.endpoints ?? []).filter((endpoint) =>
    isMetaProvider(endpoint.provider)
    && endpoint.status !== 'disconnected'
    && (endpoint.canManageAgents || isOrganizationAdmin || endpoint.id === endpointId))
  // A new trigger starts in `suggest`: an automatic reply is a choice a person makes.
  const set = (patch: Record<string, unknown>) => onChange({ ...values, mode, ...patch })
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="clients-customer-message-channel">{t('fields.channel')}</label>
        <select
          className="admin-input"
          id="clients-customer-message-channel"
          onChange={(event) => set({ endpointId: event.target.value || undefined })}
          value={endpointId}
        >
          <option value="">{t('fields.chooseClientsChannel')}</option>
          {offered.map((endpoint) => (
            <option key={endpoint.id} value={endpoint.id}>
              {`${endpoint.label} · ${providerName(tComms, endpoint.provider)}`}
            </option>
          ))}
        </select>
        {endpoints.isSuccess && offered.length === 0 ? (
          <span className="text-xs text-[color:var(--tx3)]">{t('fields.noClientsChannel')}</span>
        ) : null}
        <TriggerFieldError field="endpointId" message={errors['endpointId']} />
      </div>
      <div className="grid gap-1.5">
        <label className={fieldLabelClass} htmlFor="clients-customer-message-mode">{t('fields.mode')}</label>
        <select
          className="admin-input"
          id="clients-customer-message-mode"
          onChange={(event) => set({ mode: event.target.value })}
          value={mode}
        >
          {ClientsResponseModeSchema.options.map((option) => (
            <option key={option} value={option}>
              {t(option === 'suggest' ? 'fields.modeSuggest' : 'fields.modeAutomatic')}
            </option>
          ))}
        </select>
        <TriggerFieldError field="mode" message={errors['mode']} />
      </div>
      <InternalEventInstructionsField
        error={errors['instructions']}
        id="clients-customer-message-instructions"
        onChange={(general) => set(withInstructions(values, general))}
        value={instructionsOf(values)}
      />
    </div>
  )
}
