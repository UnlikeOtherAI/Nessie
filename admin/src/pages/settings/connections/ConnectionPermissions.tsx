import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  CommsCapabilityState,
  CommsConnectionSummary,
  GoogleCapabilityId,
} from '../../../lib/api-client'
import { Pill, type PillTone } from '../../../components/primitives/Pill'
import { FormError } from '../../../components/shared/FormActions'
import { Row, RowList } from '../../../components/shared/RowList'
import { sectionTitleClass } from '../settings-presentation'
import {
  useStartCommsConnection,
  useUpdateCommsCapabilities,
} from '../../../facades/connections/hooks'

/**
 * The Permissions section of a Google connection: one row per capability, with
 * what it lets an agent do in plain words, whether the provider granted it, and
 * the controls to grant or block it.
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


const CapabilityRow = ({
  capability,
  connection,
  disabledCapabilities,
  busy,
  onBlockChange,
}: {
  capability: CommsCapabilityState
  connection: CommsConnectionSummary
  disabledCapabilities: GoogleCapabilityId[]
  busy: boolean
  onBlockChange: (next: GoogleCapabilityId[]) => void
}) => {
  const { t } = useTranslation('settingsConnections')
  const start = useStartCommsConnection()
  const [error, setError] = useState<string | null>(null)

  const grant = async () => {
    setError(null)
    // Opened synchronously inside the click, then pointed when the mutation
    // resolves: a `window.open` after an await is outside the gesture stack and
    // Safari and popup-strict Chrome block it.
    const popup = window.open('', '_blank', 'noopener,noreferrer')
    try {
      const result = await start.mutateAsync({
        provider: 'google',
        capabilities: [capability.id],
        connectionId: connection.id,
      })
      if (popup) {
        popup.location.href = result.authorizeUrl
      } else {
        window.open(result.authorizeUrl, '_blank', 'noopener,noreferrer')
      }
    } catch {
      popup?.close()
      setError(t('permissions.requestError'))
    }
  }

  const toggleBlock = () => {
    const next = capability.blocked
      ? disabledCapabilities.filter((entry) => entry !== capability.id)
      : [...disabledCapabilities, capability.id]
    onBlockChange(next)
  }

  return (
    <Row
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-[color:var(--tx)]">
            {t(`googleCapability.${capability.id}.label`)}
          </span>
          <Pill radius="chip" size="sm" tone={RISK_TONE[capability.risk]} uppercase={false}>
            {t(`permissions.${capability.risk}`)}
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
              {t('permissions.declined')}
            </Pill>
          ) : null}
        </span>
      }
      trailing={
        capability.granted ? (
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
            {start.isPending ? t('permissions.opening') : capability.declined ? t('permissions.askAgain') : t('permissions.grant')}
          </button>
        )
      }
    >
      <p className="mt-1 text-xs leading-5 text-[color:var(--tx2)]">
        {t(`googleCapability.${capability.id}.description`)}
      </p>
      {capability.blocked ? (
        <p className="mt-1 text-[11px] leading-4 text-[color:var(--tx3)]">
          {t('permissions.blockedDescription')}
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

  if (capabilities.length === 0) {
    return null
  }

  const disabledCapabilities = capabilities
    .filter((capability) => capability.blocked)
    .map((capability) => capability.id)

  return (
    <div className="mt-4" data-testid="connection-permissions">
      <h3 className={sectionTitleClass}>{t('permissions.title')}</h3>
      <p className="mt-1 text-xs leading-5 text-[color:var(--tx3)]">
        {t('permissions.description')}
      </p>
      <div className="mt-2">
        <RowList label={t('permissions.rowLabel')}>
          {capabilities.map((capability) => (
            <CapabilityRow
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
    </div>
  )
}
