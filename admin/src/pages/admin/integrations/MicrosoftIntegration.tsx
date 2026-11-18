import type { AccountRecord } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MicrosoftConnect } from '../../../components/features/microsoft/MicrosoftConnect'
import { Section } from '../../../components/shared/PageBody'

/**
 * Microsoft 365's one authorization home. With no Microsoft account yet the
 * permission picker is the page's control; once one exists, its own page
 * (the row below) grants or blocks each permission, and signing in another
 * account is one press away.
 */
export const MicrosoftIntegration = ({ accounts }: { accounts: AccountRecord[] }) => {
  const { t } = useTranslation('settingsConnections')
  const [another, setAnother] = useState(false)
  const connected = accounts.some((account) => account.kind === 'comms' && account.service === 'microsoft')
  if (connected && !another) {
    return (
      <Section title={t('integrations.signInMicrosoft')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('microsoftPage.manageBelow')}</p>
        <div>
          <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setAnother(true)}
            type="button">{t('microsoftPage.connectAnother')}</button>
        </div>
      </Section>
    )
  }
  return (
    <div className="w-full max-w-3xl">
      <Section description={t('microsoftPage.description')} title={t('integrations.signInMicrosoft')}>
        <MicrosoftConnect />
      </Section>
    </div>
  )
}
