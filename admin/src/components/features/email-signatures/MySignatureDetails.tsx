import { hasSignatureContent } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useSignatureCatalog, useSignatureOverview, useSignatureValues } from '../../../facades/email-signature/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { SignatureDetailsForm } from './SignatureDetailsForm'
import { SignatureChoice, selectedNamedSignature } from './SignatureChoice'
import { COMPANY_SIGNATURE_PATH } from './signature-paths'
import { SignaturePreview } from './SignaturePreview'

/**
 * Your settings › Profile: the answers the company signature's fields ask of
 * you — your position, phone, whatever the admins defined. Drawn only once a
 * company signature with fields exists, because before that there is nothing
 * to answer.
 */
export const useMySignature = () => {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const overview = useSignatureOverview()
  const catalog = useSignatureCatalog()
  const navigate = useOpenRoute()
  const fields = overview.data?.fields ?? []
  const named = selectedNamedSignature(catalog.data)
  const template = named ?? overview.data?.template
  const configured = template && hasSignatureContent(template)
  const manage = catalog.data?.canManageTeam || catalog.data?.canManageOrganization
  const choose = catalog.data?.canChoose && Boolean(catalog.data.templates.length)
  return { me, t, navigate, overview, catalog, fields, named, template, configured, manage, choose }
}

export const MySignatureDetails = () => {
  const { me, t, navigate, overview, catalog, fields, named, template, configured, manage, choose } = useMySignature()
  const myValues = useSignatureValues(configured ? me?.user.id ?? null : null)
  if (!me || (!configured && !choose && !manage)) return null
  return (
    <SettingsGroup description={configured && fields.length ? t('mine.description') : undefined} title={t('mine.title')}>
      {choose && catalog.data ? <SignatureChoice catalog={catalog.data} /> : null}
      {configured && fields.length ? (
        <SettingsRow layout="stacked" title={t('mine.formTitle')}>
          <SignatureDetailsForm fields={fields} userId={me.user.id} />
        </SettingsRow>
      ) : null}
      {configured && template ? (
        <SettingsRow layout="stacked" title={t('mine.previewTitle')}>
          <SignaturePreview bodyMarkdown={template.bodyMarkdown} design={template.design}
            images={named ? catalog.data?.images : overview.data?.images}
            identity={{
              fullName: me.auth.providerType === 'uoa' ? '' : me.user.displayName ?? '',
              email: me.user.email ?? '',
              values: myValues.data?.values ?? {},
            }}
          />
        </SettingsRow>
      ) : null}
      {manage ? <button className="admin-button admin-button-secondary justify-self-start" type="button"
        onClick={() => void navigate(COMPANY_SIGNATURE_PATH)}>{t('library.manage')}</button> : null}
    </SettingsGroup>
  )
}
