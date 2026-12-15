import { useTranslation } from 'react-i18next'
import { hasSignatureContent } from '@nessie/schemas'

import {
  useMailboxSignatureSettings,
  useSetMailboxSignatureSettings,
  useSignatureCatalog,
  useSignatureOverview,
  useSignatureValues,
} from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { Switch } from '../../primitives/Switch'
import { SignatureChoice, selectedNamedSignature } from './SignatureChoice'
import { SignaturePreview } from './SignaturePreview'
import { COMPANY_SIGNATURE_PATH } from './signature-paths'

/**
 * The company signature an email will leave with, drawn under its body in the
 * email composer: the person writing it signs with their own details, through
 * the mailbox's signature setting. Where the composer may choose for this one
 * email (Mail), a switch overrides the mailbox's setting and the choice rides
 * the draft. Drawn only when a company signature exists and the mailbox's
 * setting can be read — a block for appending nothing is noise.
 */
export const ComposerSignature = ({
  accountId,
  address,
  onChange,
  value = null,
}: {
  /** The accounts id, `mailbox:<id>` or `comms:<id>`; null while the sending account is unknown. */
  accountId: string | null
  /** The address it leaves from, which `{EMAIL}` shows. */
  address: string
  /** Present when this email may turn the signature on or off. */
  onChange?: (include: boolean) => void
  /** The draft's override, or null meaning "the mailbox's setting". */
  value?: boolean | null
}) => {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const overview = useSignatureOverview()
  const navigate = useOpenRoute()
  const catalog = useSignatureCatalog()
  const named = selectedNamedSignature(catalog.data)
  const template = named ?? overview.data?.template
  const choice = catalog.data ? <SignatureChoice catalog={catalog.data} /> : null
  const configured = template && hasSignatureContent(template)
  const settings = useMailboxSignatureSettings(configured ? accountId : null)
  const save = useSetMailboxSignatureSettings(accountId)
  const myValues = useSignatureValues(configured ? me?.user.id ?? null : null)
  if (!me || !overview.data || !template || catalog.isPending) return null
  if (catalog.isError) return <button type="button" className="admin-button admin-button-secondary justify-self-start"
    onClick={() => void catalog.refetch()}>{t('panel.loadError')}</button>
  if (!configured) return <div className="grid gap-2">{choice}{
    catalog.data?.canManageTeam || overview.data.canManage ? (
    <button className="admin-button admin-button-secondary justify-self-start" type="button"
      onClick={() => void navigate(COMPANY_SIGNATURE_PATH)}>{t('compose.addCompany')}</button>
    ) : null}
  </div>
  if (!settings.data) return choice
  const included = value ?? settings.data.enabled
  if (!included && !settings.data.enabled) return <div className="grid gap-2">{choice}{settings.data.canManage ? (
    <div className="flex flex-wrap items-center gap-2" data-testid="composer-signature-off">
      <span className="text-sm text-[color:var(--tx3)]">{t('compose.addressOff')}</span>
      <button className="admin-button admin-button-secondary" type="button" disabled={save.isPending}
        onClick={() => save.mutate({ enabled: true }, { onSuccess: () => onChange?.(true) })}>
        {t('compose.turnOn')}
      </button>
      {save.isError ? <span role="alert">{formErrorMessage(save.error, t('mailbox.saveError'))}</span> : null}
    </div>
  ) : null}</div>
  return (
    <div className="grid gap-1" data-testid="composer-signature">
      {choice}
      {onChange ? (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-[color:var(--tx3)]">
            {included ? t('compose.included') : t('compose.excluded')}
          </span>
          <Switch checked={included} label={t('compose.toggle')} onChange={onChange} />
        </div>
      ) : null}
      {included ? (
        <SignaturePreview
          bodyMarkdown={template.bodyMarkdown}
          design={template.design}
          images={named ? catalog.data?.images : overview.data.images}
          framed={false}
          identity={{
            // A UOA-bound organisation's names live in UOA; the sender leaves the line out, so the preview does too.
            fullName: me.auth.providerType === 'uoa' ? '' : me.user.displayName ?? '',
            email: address,
            values: myValues.data?.values ?? {},
          }}
        />
      ) : null}
    </div>
  )
}
