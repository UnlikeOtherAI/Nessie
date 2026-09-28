import { Link } from 'react-router-dom'
import { GoogleCapabilityIdSchema } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { GoogleCapabilityId } from '../../../lib/api-client'

/**
 * The in-chat permission request.
 *
 * Posted by a Google tool that hit a missing scope, from
 * `{ card: { kind: 'google_scope_request', capabilityId } }`. The capability id
 * is server-authored — it comes from the tool that failed, never from model
 * output — so this card cannot be talked into asking for something broader.
 *
 * Its action opens Personal → Google, where the person selects an account
 * and reviews permissions in the one authorization surface.
 */

const CAPABILITY_IDS = new Set<string>(GoogleCapabilityIdSchema.options)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const readGoogleScopeRequest = (
  metadata: Record<string, unknown> | undefined,
): GoogleCapabilityId | null => {
  const card = metadata?.card
  if (!isRecord(card) || card.kind !== 'google_scope_request') return null
  const id = card.capabilityId
  return typeof id === 'string' && CAPABILITY_IDS.has(id as GoogleCapabilityId)
    ? (id as GoogleCapabilityId)
    : null
}

export const GoogleScopeRequestCard = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation(['channels', 'settingsConnections'])
  const capabilityId = readGoogleScopeRequest(metadata)

  if (!capabilityId) return null
  const capabilityLabel = t(`googleCapability.${capabilityId}.label`, { ns: 'settingsConnections' })
  const capabilityDescription = t(`googleCapability.${capabilityId}.description`, { ns: 'settingsConnections' })

  return (
    <div
      className="mt-2 max-w-2xl rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3"
      data-testid="google-scope-request-card"
    >
      <span className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]">
        {t('googleScope.needed')}
      </span>
      <div className="mt-1 text-sm font-semibold text-[color:var(--tx)]">
        {capabilityLabel}
      </div>
      <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
        {capabilityDescription}
      </p>
      <div className="mt-3">
        <Link className="admin-button admin-button-primary" data-testid="google-scope-grant" to="/settings/google">
          {t('googlePage.manage', { ns: 'settingsConnections' })}
        </Link>
      </div>
    </div>
  )
}
