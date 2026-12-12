import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useMailboxSignatureSettings,
  useSetMailboxSignatureSettings,
  useSignatureOverview,
} from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { MailboxSignatureSection } from './MailboxSignatureSection'

/**
 * The account page's signature section, for a connected mailbox or Gmail
 * account: reads and writes `GET|PUT /api/v1/identity/accounts/:accountId/signature` and
 * hands the questions to the one shared section — the same one the hosted
 * agent mailbox draws, so the two surfaces cannot drift.
 */
export const AccountSignatureSettings = ({ accountId, address }: { accountId: string; address: string }) => {
  const { t } = useTranslation('emailSignatures')
  const overview = useSignatureOverview()
  const settings = useMailboxSignatureSettings(accountId)
  const save = useSetMailboxSignatureSettings(accountId)
  const [saveError, setSaveError] = useState<string | null>(null)

  return (
    <QueryState
      errorLabel={t('mailbox.loadError')}
      loadingLabel={t('mailbox.loading')}
      query={settings}
    >
      {() => settings.data ? (
        <div className="grid min-w-0 gap-2">
          <MailboxSignatureSection
            address={address}
            agentName={null}
            onSave={(change) => {
              setSaveError(null)
              save.mutate(change, {
                onError: (cause) => setSaveError(formErrorMessage(cause, t('mailbox.saveError'))),
              })
            }}
            overview={overview.data ?? null}
            saving={save.isPending}
            settings={settings.data}
          />
          <FormError>{saveError}</FormError>
        </div>
      ) : null}
    </QueryState>
  )
}
