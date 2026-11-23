import { Link, useLocation } from 'react-router-dom'
import {
  GoogleCapabilityIdSchema,
  GoogleScopeRequestRemedySchema,
  integrationPath,
  MicrosoftCapabilityIdSchema,
  type GoogleCapabilityId,
  type GoogleScopeRequestRemedy,
  type MicrosoftCapabilityId,
} from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { GoogleCapabilityIcon } from '../../shared/GoogleProductIcon'
import { MicrosoftCapabilityIcon } from '../microsoft/MicrosoftCapabilityIcon'

/**
 * The in-chat connect-or-grant request, for Google and Microsoft alike.
 *
 * Posted by a provider tool that hit a missing permission, or found no usable
 * account at all, from `{ card: { kind: 'google_scope_request' |
 * 'microsoft_scope_request', capabilityId, remedy } }`. Both fields are
 * server-authored — they come from the tool that failed, never from model
 * output — so this card cannot be talked into asking for something broader.
 *
 * Its action opens the provider's own authorization home: Personal → Google
 * for Google, the Microsoft 365 page for Microsoft. With `remedy: 'connect'`
 * there is no account to grant a permission on yet, so the card asks for an
 * account. A card written before the remedy existed reads as a permission
 * request.
 */

const GOOGLE_IDS = new Set<string>(GoogleCapabilityIdSchema.options)
const MICROSOFT_IDS = new Set<string>(MicrosoftCapabilityIdSchema.options)

const MICROSOFT_365_PAGE = integrationPath('microsoft-365')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export type GoogleScopeRequest = { capabilityId: GoogleCapabilityId; remedy: GoogleScopeRequestRemedy }
export type MicrosoftScopeRequest = { capabilityId: MicrosoftCapabilityId; remedy: GoogleScopeRequestRemedy }

const readRequest = (
  metadata: Record<string, unknown> | undefined,
  kind: string,
  ids: Set<string>,
): { capabilityId: string; remedy: GoogleScopeRequestRemedy } | null => {
  const card = metadata?.card
  if (!isRecord(card) || card.kind !== kind) return null
  const id = card.capabilityId
  if (typeof id !== 'string' || !ids.has(id)) return null
  const remedy = GoogleScopeRequestRemedySchema.safeParse(card.remedy)
  return { capabilityId: id, remedy: remedy.success ? remedy.data : 'grant' }
}

export const readGoogleScopeRequest = (metadata: Record<string, unknown> | undefined): GoogleScopeRequest | null =>
  readRequest(metadata, 'google_scope_request', GOOGLE_IDS) as GoogleScopeRequest | null

export const readMicrosoftScopeRequest = (
  metadata: Record<string, unknown> | undefined,
): MicrosoftScopeRequest | null =>
  readRequest(metadata, 'microsoft_scope_request', MICROSOFT_IDS) as MicrosoftScopeRequest | null

export const ScopeRequestCard = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation(['channels', 'settingsConnections'])
  const { pathname, search, hash } = useLocation()
  const google = readGoogleScopeRequest(metadata)
  const microsoft = google ? null : readMicrosoftScopeRequest(metadata)
  const request = google ?? microsoft
  if (!request) return null

  const provider = google ? 'google' : 'microsoft'
  const connect = request.remedy === 'connect'
  const copy = `${provider}Capability.${request.capabilityId}`
  const ns = { ns: 'settingsConnections' }
  const action = google
    ? { label: t(connect ? 'googlePage.connect' : 'googlePage.manage', ns), to: '/settings/google' }
    : { label: t(connect ? 'microsoftPage.connect' : 'microsoftPage.manage', ns), to: MICROSOFT_365_PAGE }

  return (
    <div
      className="mt-2 max-w-2xl rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3"
      data-testid={`${provider}-scope-request-card`}
    >
      <span className="text-[11px] font-semibold uppercase text-[color:var(--tx3)]">
        {connect
          ? t(google ? 'googleScope.connectNeeded' : 'microsoftScope.connectNeeded')
          : t('googleScope.needed')}
      </span>
      <div className="mt-1 flex items-center gap-2 text-sm font-semibold text-[color:var(--tx)]">
        {google
          ? <GoogleCapabilityIcon capabilityId={google.capabilityId} size={18} />
          : microsoft ? <MicrosoftCapabilityIcon capabilityId={microsoft.capabilityId} size={18} /> : null}
        {t(`${copy}.label`, ns)}
      </div>
      <p className="mt-1 text-sm leading-6 text-[color:var(--tx2)]">
        {t(`${copy}.description`, ns)}
      </p>
      <div className="mt-3">
        <Link className="admin-button admin-button-primary" data-testid={`${provider}-scope-grant`} to={action.to}
          state={{ consentReturnPath: `${pathname}${search}${hash}` }}>
          {action.label}
        </Link>
      </div>
    </div>
  )
}
