import { useTranslation } from 'react-i18next'
import type { MailboxConnectionScope } from '../../../lib/api-client'

type MailboxConnectionIdentityFieldsProps = {
  label: string
  onLabelChange: (value: string) => void
  scope: MailboxConnectionScope
}

/**
 * The optional human name belongs to the mailbox identity,
 * so the address-first and advanced paths share these controls verbatim.
 */
export const MailboxConnectionIdentityFields = ({
  label,
  onLabelChange,
  scope,
}: MailboxConnectionIdentityFieldsProps) => {
  const { t } = useTranslation('mailConnections')
  return (
  <>
    <label className="grid gap-1 text-sm">
      <span className="text-[color:var(--tx2)]">
        {t('setup.nameConnection')} <span className="text-[color:var(--tx3)]">({t('setup.optional')})</span>
      </span>
      <input
        className="admin-input"
        onChange={(event) => onLabelChange(event.target.value)}
        placeholder={scope === 'team' ? t('setup.supportInbox') : t('setup.workEmail')}
        value={label}
      />
    </label>
  </>
  )
}
