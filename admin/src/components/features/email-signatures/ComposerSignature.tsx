import { useTranslation } from 'react-i18next'

import {
  useMailboxSignatureSettings,
  useSignatureOverview,
  useSignatureValues,
} from '../../../facades/email-signature/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Switch } from '../../primitives/Switch'
import { SignaturePreview } from './SignaturePreview'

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
  const template = overview.data?.template.bodyMarkdown ?? ''
  // Nothing to sign with until the company has a template; only then are this person's details read.
  const settings = useMailboxSignatureSettings(template.trim() ? accountId : null)
  const myValues = useSignatureValues(template.trim() ? me?.user.id ?? null : null)
  if (!me || !template.trim() || !settings.data) return null
  const included = value ?? settings.data.enabled
  if (!included && !onChange) return null
  return (
    <div className="grid gap-1" data-testid="composer-signature">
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
          bodyMarkdown={template}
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
