import { GOOGLE_CAPABILITIES } from '@nessie/schemas/google-capabilities'
import { useTranslation } from 'react-i18next'

import { CapabilityPicker } from '../comms/CapabilityPicker'
import { GoogleCapabilityIcon } from '../../shared/GoogleProductIcon'

/** Google's first-connection picker, driven by the server's capability catalog. */
export const GoogleConnect = () => {
  const { t } = useTranslation('settingsConnections')
  return (
    <CapabilityPicker
      capabilities={GOOGLE_CAPABILITIES.map(({ id }) => ({
        description: t(`googleCapability.${id}.description`),
        icon: <GoogleCapabilityIcon capabilityId={id} />,
        id,
        label: t(`googleCapability.${id}.label`),
      }))}
      initiallySelected={GOOGLE_CAPABILITIES.map(({ id }) => id)}
      provider="google"
      providerName="Google"
      startFailedLabel={t('google.startFailed')}
    />
  )
}
