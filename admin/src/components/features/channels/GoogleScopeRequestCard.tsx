import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { GoogleCapabilityId } from '../../../lib/api-client'
import {
  useCommsConnections,
  useStartCommsConnection,
} from '../../../facades/connections/hooks'

/**
 * The in-chat permission request.
 *
 * Posted by a Google tool that hit a missing scope, from
 * `{ card: { kind: 'google_scope_request', capabilityId } }`. The capability id
 * is server-authored — it comes from the tool that failed, never from model
 * output — so this card cannot be talked into asking for something broader.
 *
 * It exists so a missing permission is recoverable in the conversation where
 * the person is standing, rather than a refusal they have to go elsewhere to
 * act on.
 */

const CAPABILITY_IDS = new Set<GoogleCapabilityId>([
  'gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify',
  'calendar.read', 'calendar.freebusy', 'calendar.write', 'meet.create', 'contacts.read',
])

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
  const connections = useCommsConnections()
  const start = useStartCommsConnection()
  const [error, setError] = useState<string | null>(null)

  if (!capabilityId) return null
  const capabilityLabel = t(`googleCapability.${capabilityId}.label`, { ns: 'settingsConnections' })
  const capabilityDescription = t(`googleCapability.${capabilityId}.description`, { ns: 'settingsConnections' })

  const google = connections.data?.connections.find(
    (entry) => entry.provider === 'google' && entry.status === 'active',
  )

  const grant = async () => {
    setError(null)
    // Opened synchronously inside the click, then pointed when the mutation
    // resolves: a `window.open` after an await is outside the gesture stack and
    // Safari and popup-strict Chrome block it.
    const popup = window.open('', '_blank', 'noopener,noreferrer')
    try {
      const result = await start.mutateAsync({
        provider: 'google',
        capabilities: [capabilityId],
        // Widen the existing connection when there is one, so granting here
        // never creates a second account or narrows what is already held.
        ...(google ? { connectionId: google.id } : {}),
      })
      if (popup) {
        popup.location.href = result.authorizeUrl
      } else {
        window.open(result.authorizeUrl, '_blank', 'noopener,noreferrer')
      }
    } catch {
      popup?.close()
      setError(t('googleScope.startError'))
    }
  }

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
      {error ? (
        <p className="mt-1 text-[11px] text-[color:var(--danger-text)]">{error}</p>
      ) : null}
      <div className="mt-3">
        <button
          className="admin-button admin-button-primary"
          data-testid="google-scope-grant"
          disabled={start.isPending}
          onClick={() => void grant()}
          type="button"
        >
          {start.isPending ? t('googleScope.opening') : t('googleScope.grant')}
        </button>
      </div>
    </div>
  )
}
