import { useTranslation } from 'react-i18next'

import { useSignatureOverview, useSignatureValues } from '../../../facades/email-signature/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { SignatureDetailsForm } from './SignatureDetailsForm'
import { SignaturePreview } from './SignaturePreview'

/**
 * Your settings › Profile: the answers the company signature's fields ask of
 * you — your position, phone, whatever the admins defined. Drawn only once a
 * company signature with fields exists, because before that there is nothing
 * to answer.
 */
export const MySignatureDetails = () => {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const overview = useSignatureOverview()
  const fields = overview.data?.fields ?? []
  const template = overview.data?.template.bodyMarkdown ?? ''
  const myValues = useSignatureValues(me?.user.id ?? null)
  if (!me || template.trim().length === 0 || fields.length === 0) return null
  return (
    <SettingsGroup description={t('mine.description')} title={t('mine.title')}>
      <SettingsRow layout="stacked" title={t('mine.formTitle')}>
        <SignatureDetailsForm fields={fields} userId={me.user.id} />
      </SettingsRow>
      <SettingsRow layout="stacked" title={t('mine.previewTitle')}>
        <SignaturePreview
          bodyMarkdown={template}
          design={overview.data?.template.design}
          images={overview.data?.images}
          identity={{
            fullName: me.auth.providerType === 'uoa' ? '' : me.user.displayName ?? '',
            email: me.user.email ?? '',
            values: myValues.data?.values ?? {},
          }}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}
