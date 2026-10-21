import { useTranslation } from 'react-i18next'

import {
  useMailboxSignatureSettings,
  useSetMailboxSignatureSettings,
  useSignatureOverview,
} from '../../../facades/email-signature/hooks'
import { QueryState } from '../../shared/QueryState'
import { MailboxSignatureSection } from './MailboxSignatureSection'

/**
 * The account page's signature section, for a connected mailbox or Gmail
 * account: reads and writes `GET|PUT /api/accounts/:accountId/signature` and
 * hands the questions to the one shared section — the same one the hosted
 * agent mailbox draws, so the two surfaces cannot drift.
 */
export const AccountSignatureSettings = ({ accountId, address }: { accountId: string; address: string }) => {
  const { t } = useTranslation('emailSignatures')
  const overview = useSignatureOverview()
  const settings = useMailboxSignatureSettings(accountId)
  const save = useSetMailboxSignatureSettings(accountId)

  return (
    <QueryState
      errorLabel={t('mailbox.loadError')}
      loadingLabel={t('mailbox.loading')}
      query={settings}
    >
      {() => settings.data ? (
        <MailboxSignatureSection
          address={address}
          agentName={null}
          onSave={(change) => save.mutate(change)}
          overview={overview.data ?? null}
          saving={save.isPending}
          settings={settings.data}
        />
      ) : null}
    </QueryState>
  )
}
