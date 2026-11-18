import { MICROSOFT_CAPABILITIES, selfGrantableMicrosoftCapabilities } from '@nessie/schemas/microsoft-capabilities'
import { useTranslation } from 'react-i18next'

import { Pill } from '../../primitives/Pill'
import { CapabilityPicker } from '../comms/CapabilityPicker'
import { MicrosoftCapabilityIcon } from './MicrosoftCapabilityIcon'

/**
 * Microsoft 365's first-connection picker, driven by the Microsoft catalog.
 * A permission Microsoft lets only a tenant administrator grant is marked,
 * and starts unselected, so the obvious path does not end on Microsoft's
 * "Need admin approval" screen.
 */
const SELF_GRANTABLE = selfGrantableMicrosoftCapabilities()

export const MicrosoftConnect = () => {
  const { t } = useTranslation('settingsConnections')
  return (
    <CapabilityPicker
      capabilities={MICROSOFT_CAPABILITIES.map(({ adminConsent, id }) => ({
        description: (
          <span className="grid gap-1">
            <span>{t(`microsoftCapability.${id}.description`)}</span>
            {adminConsent ? (
              <span>
                <Pill radius="chip" size="sm" tone="warning" uppercase={false}>{t('microsoftPage.adminApproval')}</Pill>
              </span>
            ) : null}
          </span>
        ),
        icon: <MicrosoftCapabilityIcon capabilityId={id} />,
        id,
        label: t(`microsoftCapability.${id}.label`),
      }))}
      footnote={<p className="text-sm text-[color:var(--tx2)]">{t('microsoftPage.adminApprovalNote')}</p>}
      grantAll={{ ids: SELF_GRANTABLE, label: t('microsoftPage.grantAll') }}
      initiallySelected={SELF_GRANTABLE}
      provider="microsoft"
      providerName="Microsoft"
      startFailedLabel={t('integrations.connectFailed', { service: 'Microsoft' })}
    />
  )
}
