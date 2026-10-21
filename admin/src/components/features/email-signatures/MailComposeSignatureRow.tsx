import { useTranslation } from 'react-i18next'

import {
  useMailboxSignatureSettings,
  useSignatureOverview,
} from '../../../facades/email-signature/hooks'
import { Switch } from '../../primitives/Switch'

/**
 * The composer's per-email signature choice. The mailbox's setting is the
 * default; this switch overrides it for the one email being written, and the
 * choice rides the compose draft so a reload keeps it. Drawn only when a
 * company signature exists — a switch for appending nothing is noise.
 */
export const MailComposeSignatureRow = ({
  accountId,
  onChange,
  value,
}: {
  /** The accounts id, `mailbox:<id>` or `comms:<id>`. */
  accountId: string
  onChange: (include: boolean) => void
  /** The draft's override, or null meaning "the mailbox's setting". */
  value: boolean | null
}) => {
  const { t } = useTranslation('emailSignatures')
  const overview = useSignatureOverview()
  const settings = useMailboxSignatureSettings(accountId)
  const hasTemplate = (overview.data?.template.bodyMarkdown ?? '').trim().length > 0
  if (!hasTemplate || !settings.data) return null
  const effective = value ?? settings.data.enabled
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block text-sm text-[color:var(--tx2)]">{t('compose.toggle')}</span>
        <span className="block text-xs text-[color:var(--tx3)]">
          {effective ? t('compose.included') : t('compose.excluded')}
        </span>
      </span>
      <Switch checked={effective} label={t('compose.toggle')} onChange={onChange} />
    </div>
  )
}
