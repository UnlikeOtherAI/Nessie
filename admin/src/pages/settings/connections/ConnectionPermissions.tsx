import { GoogleCapabilityIdSchema, MicrosoftCapabilityIdSchema, type CommsCapabilityId } from '@nessie/schemas'
import { GOOGLE_CAPABILITIES } from '@nessie/schemas/google-capabilities'
import { selfGrantableMicrosoftCapabilities } from '@nessie/schemas/microsoft-capabilities'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  CommsCapabilityState,
  CommsConnectionSummary,
} from '../../../lib/api-client'
import { GoogleCapabilityIcon } from '../../../components/shared/GoogleProductIcon'
import { MicrosoftCapabilityIcon } from '../../../components/features/microsoft/MicrosoftCapabilityIcon'
import { Pill, type PillTone } from '../../../components/primitives/Pill'
import { FormError } from '../../../components/shared/FormActions'
import { Row, RowList } from '../../../components/shared/RowList'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCapabilityApproved, useUpdateCommsCapabilities } from '../../../facades/connections/hooks'

/**
 * A capability's mark, read from the connection's own catalog: Google's product
 * marks, or a Microsoft 365 product glyph. Both catalogs name the calendar
 * `calendar.read`, so the id alone never says whose mark it is.
 */
const CapabilityIcon = ({ id, provider }: { id: CommsCapabilityId; provider: string }) => {
  if (provider === 'google') {
    const google = GoogleCapabilityIdSchema.safeParse(id)
    return google.success ? <GoogleCapabilityIcon capabilityId={google.data} /> : null
  }
  const microsoft = provider === 'microsoft' ? MicrosoftCapabilityIdSchema.safeParse(id) : null
  return microsoft?.success ? <MicrosoftCapabilityIcon capabilityId={microsoft.data} /> : null
}

/**
 * What grant-all asks for: every Google capability, or every Microsoft one a
 * person can grant without an administrator — asking for an
 * administrator-only permission would stop the whole sign-in.
 */
export const grantAllIds = (provider: CommsConnectionSummary['provider']): CommsCapabilityId[] =>
  provider === 'microsoft' ? selfGrantableMicrosoftCapabilities() : GOOGLE_CAPABILITIES.map(({ id }) => id)

/**
 * The rows of a Google or Microsoft account's Permissions section, whose heading the account
 * page gives: one row per capability, with what it lets an agent do in plain
 * words, whether the provider granted it, and the controls to grant or block it.
 *
 * Three states, deliberately distinct because their remedies differ:
 *   granted  — usable now
 *   declined — asked for on the last authorization and refused at Google's
 *              consent screen, so the fix is to ask again
 *   blocked  — granted at Google but switched off here. Google cannot revoke a
 *              single scope (only the whole grant), so this is a local gate
 *              enforced when a tool asks for a credential — and the copy says
 *              so rather than claiming the permission was revoked.
 */

const RISK_TONE: Record<CommsCapabilityState['risk'], PillTone> = {
  read: 'muted',
  write: 'accent',
  send: 'warning',
}

export const RISK_LABEL_KEY: Record<CommsCapabilityState['risk'], string> = {
  read: 'permissions.read',
  write: 'permissions.write',
  send: 'permissions.send',
}

const CapabilityRow = ({
  approved,
  capability,
  connection,
  disabledCapabilities,
  busy,
  onBlockChange,
}: {
  /** Whether the operator has approved this permission for the installation's sign-in. */
  approved: boolean
  capability: CommsCapabilityState
  connection: CommsConnectionSummary
  disabledCapabilities: CommsCapabilityId[]
  busy: boolean
  onBlockChange: (next: CommsCapabilityId[]) => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const start = useAuthorizeCommsConnection()
  const [error, setError] = useState<string | null>(null)

  const grant = async () => {
    setError(null)
    try {
      await start.authorize({
        provider: connection.provider,
        capabilities: [capability.id],
        connectionId: connection.id,
      })
    } catch {
      setError(t('permissions.requestError'))
    }
  }

  const toggleBlock = () => {
    const next = capability.blocked
      ? disabledCapabilities.filter((entry) => entry !== capability.id)
      : [...disabledCapabilities, capability.id]
    onBlockChange(next)
  }

  const copy = `${connection.provider}Capability.${capability.id}`
  return (
    <Row
      leading={<CapabilityIcon id={capability.id} provider={connection.provider} />}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[color:var(--tx)]">
            {t(`${copy}.label`)}
          </span>
          <Pill radius="chip" size="sm" tone={RISK_TONE[capability.risk]} uppercase={false}>
            {t(RISK_LABEL_KEY[capability.risk])}
          </Pill>
          {capability.granted && !capability.blocked ? (
            <Pill radius="chip" size="sm" tone="success" uppercase={false}>
              {t('permissions.granted')}
            </Pill>
          ) : null}
          {capability.blocked ? (
            <Pill radius="chip" size="sm" tone="warning" uppercase={false}>
              {t('permissions.blockedHere')}
            </Pill>
          ) : null}
          {capability.declined ? (
            <Pill radius="chip" size="sm" tone="danger" uppercase={false}>
              {t(connection.provider === 'microsoft' ? 'microsoftPage.declined' : 'permissions.declined')}
            </Pill>
          ) : null}
          {approved ? null : (
            <Pill radius="chip" size="sm" tone="muted" uppercase={false}>
              {t('permissions.notAvailable')}
            </Pill>
          )}
          {capability.adminConsent && !capability.granted ? (
            <Pill radius="chip" size="sm" tone="warning" uppercase={false}>
              {t('microsoftPage.adminApproval')}
            </Pill>
          ) : null}
        </span>
      }
      trailing={
        !approved ? null : capability.granted ? (
          <button
            className="admin-button admin-button-secondary"
            disabled={busy}
            onClick={toggleBlock}
            type="button"
          >
            {capability.blocked ? t('permissions.unblock') : t('permissions.block')}
          </button>
        ) : (
          <button
            className="admin-button admin-button-primary"
            disabled={start.isPending}
            onClick={() => void grant()}
            type="button"
          >
            {start.isPending
              ? t('permissions.opening')
              : capability.declined
                ? t('permissions.askAgain')
                : t('permissions.grant')}
          </button>
        )
      }
    >
      <p className="mt-1 text-xs leading-5 text-[color:var(--tx2)]">
        {t(`${copy}.description`)}
      </p>
      {approved ? null : (
        <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]" data-testid={`capability-not-enabled-${capability.id}`}>
          {t('permissions.notEnabled')}
        </p>
      )}
      {capability.blocked ? (
        <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]">
          {t(connection.provider === 'microsoft' ? 'microsoftPage.blockedDescription' : 'permissions.blockedDescription')}
        </p>
      ) : null}
      <FormError className="mt-1">{error}</FormError>
    </Row>
  )
}

export const ConnectionPermissions = ({
  connection,
  capabilities,
}: {
  connection: CommsConnectionSummary
  capabilities: CommsCapabilityState[]
}) => {
  const { t } = useTranslation('settingsConnections')
  const update = useUpdateCommsCapabilities()
  const start = useAuthorizeCommsConnection()
  const approval = useCapabilityApproved(connection.provider)
  const [error, setError] = useState<string | null>(null)

  const grantAll = async () => {
    setError(null)
    try {
      await start.authorize({
        provider: connection.provider, connectionId: connection.id,
        // Never a permission the operator has not approved for the sign-in.
        capabilities: grantAllIds(connection.provider).filter((id) => approval.isApproved(id)),
      })
    } catch {
      setError(t('permissions.requestError'))
    }
  }

  if (capabilities.length === 0) {
    return null
  }

  const disabledCapabilities = capabilities
    .filter((capability) => capability.blocked)
    .map((capability) => capability.id)

  return (
    <div data-testid="connection-permissions">
      <div className="mb-4 grid gap-2">
        <div><button
          className="admin-button admin-button-primary"
          disabled={start.isPending || !approval.ready}
          onClick={() => void grantAll()}
          type="button"
        >{start.isPending ? t('google.opening')
          : t(connection.provider === 'microsoft' ? 'microsoftPage.grantAll' : 'googlePage.grantAll')}</button></div>
        {disabledCapabilities.length > 0 ? <p className="text-sm text-[color:var(--tx2)]">{t(connection.provider === 'microsoft' ? 'microsoftPage.localBlocks' : 'googlePage.localBlocks')}</p> : null}
        <FormError>{error ?? (update.isError ? t('permissions.requestError') : null)}</FormError>
      </div>
      <RowList label={t('permissions.rowLabel')}>
        {capabilities.map((capability) => (
          <CapabilityRow
            approved={approval.isApproved(capability.id)}
            busy={update.isPending}
            capability={capability}
            connection={connection}
            disabledCapabilities={disabledCapabilities}
            key={capability.id}
            onBlockChange={(next) =>
              update.mutate({ id: connection.id, disabledCapabilities: next })
            }
          />
        ))}
      </RowList>
    </div>
  )
}
