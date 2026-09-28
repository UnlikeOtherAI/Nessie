import { Link } from 'react-router-dom'
import {
  GoogleCapabilityIdSchema,
  GoogleScopeRequestRemedySchema,
  type GoogleScopeRequestRemedy,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import type { GoogleCapabilityId } from '../../../lib/api-client'
import { GoogleCapabilityIcon } from '../google/GoogleProductIcon'

/**
 * The in-chat Google request.
 *
 * Posted by a Google tool that hit a missing scope, or found no usable Google
 * account at all, from
 * `{ card: { kind: 'google_scope_request', capabilityId, remedy } }`. Both
 * fields are server-authored — they come from the tool that failed, never from
 * model output — so this card cannot be talked into asking for something
 * broader.
 *
 * Its action opens Personal → Google, which offers the first connection when
 * the person has no Google account and lists their accounts otherwise. With
 * `remedy: 'connect'` there is no account to grant a permission on yet, so the
 * card asks for an account and its button says Connect Google. A card written
 * before the remedy existed reads as a permission request.
 */

const CAPABILITY_IDS = new Set<string>(GoogleCapabilityIdSchema.options)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export type GoogleScopeRequest = {
  capabilityId: GoogleCapabilityId
  remedy: GoogleScopeRequestRemedy
}

export const readGoogleScopeRequest = (
  metadata: Record<string, unknown> | undefined,
): GoogleScopeRequest | null => {
  const card = metadata?.card
  if (!isRecord(card) || card.kind !== 'google_scope_request') return null
  const id = card.capabilityId
  if (typeof id !== 'string' || !CAPABILITY_IDS.has(id)) return null
  const remedy = GoogleScopeRequestRemedySchema.safeParse(card.remedy)
  return {
    capabilityId: id as GoogleCapabilityId,
    remedy: remedy.success ? remedy.data : 'grant',
  }
}

export const GoogleScopeRequestCard = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation(['channels', 'settingsConnections'])
  const request = readGoogleScopeRequest(metadata)

  if (!request) return null
  const { capabilityId } = request
  const connect = request.remedy === 'connect'
  const capabilityLabel = t(`googleCapability.${capabilityId}.label`, { ns: 'settingsConnections' })
  const capabilityDescription = t(`googleCapability.${capabilityId}.description`, { ns: 'settingsConnections' })

  return (
    <div
      className="mt-2 max-w-2xl rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3"
      data-testid="google-scope-request-card"
    >
      <span className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]">
        {connect ? t('googleScope.connectNeeded') : t('googleScope.needed')}
      </span>
      <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-[color:var(--tx)]">
        <GoogleCapabilityIcon capabilityId={capabilityId} size={18} />
        {capabilityLabel}
      </div>
      <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
        {capabilityDescription}
      </p>
      <div className="mt-3">
        <Link className="admin-button admin-button-primary" data-testid="google-scope-grant" to="/settings/google">
          {connect
            ? t('googlePage.connect', { ns: 'settingsConnections' })
            : t('googlePage.manage', { ns: 'settingsConnections' })}
        </Link>
      </div>
    </div>
  )
}
