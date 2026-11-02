import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { normalizeSignatureTokens } from '@nessie/schemas'

import { useSignatureOverview, useSignatureValues, useUpdateSignatureTemplate } from '../../../facades/email-signature/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { FormError } from '../../shared/FormActions'
import { QueryState } from '../../shared/QueryState'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { SignatureFieldsManager } from './SignatureFieldsManager'
import { SignaturePreview } from './SignaturePreview'
import { SignatureTemplateEditor } from './SignatureTemplateEditor'
import { sampleIdentity } from './signature-preview'

/**
 * The company signature's home (Admin › Email addresses › Signature): the one
 * template every mailbox that turned it on appends, edited here and nowhere
 * else — changing it changes the next email everyone sends, agents included.
 * The editor keeps its Save; the preview substitutes the signed-in admin's own
 * details so every line stays visible while it is written.
 */
export const CompanySignaturePanel = () => {
  const { t } = useTranslation('emailSignatures')
  const { me } = useAuthSession()
  const overview = useSignatureOverview()
  const save = useUpdateSignatureTemplate()
  const [draft, setDraft] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const myId = me?.user.id ?? null
  const myValues = useSignatureValues(myId)

  return (
    <QueryState errorLabel={t('panel.loadError')} loadingLabel={t('panel.loading')} query={overview}>
      {() => {
        const loaded = overview.data
        if (!loaded) return null
        const stored = loaded.template.bodyMarkdown
        const value = draft ?? stored
        const dirty = value !== stored
        const identity = sampleIdentity(
          loaded.fields,
          { fullName: me?.auth.providerType === 'uoa' ? '' : me?.user.displayName ?? '',
            email: me?.user.email ?? '' },
          myValues.data?.values ?? {},
        )
        return (
          <div className="grid min-w-0 gap-6">
            <SettingsGroup description={t('panel.description')} title={t('panel.title')}>
              <SettingsRow layout="stacked" title={t('panel.editorTitle')}>
                <div className="grid min-w-0 gap-3">
                  <SignatureTemplateEditor
                    disabled={!loaded.canManage || save.isPending}
                    fields={loaded.fields}
                    onChange={setDraft}
                    value={value}
                  />
                  <FormError>{saveError}</FormError>
                  <div className="flex items-center gap-3">
                    <button
                      className="admin-button admin-button-primary"
                      disabled={!dirty || !loaded.canManage || save.isPending}
                      onClick={() => {
                        setSaveError(null)
                        save.mutate(normalizeSignatureTokens(value), {
                          onError: (cause) => setSaveError(formErrorMessage(cause, t('panel.saveError'))),
                          onSuccess: () => setDraft(null),
                        })
                      }}
                      type="button"
                    >
                      {save.isPending ? t('panel.saving') : t('panel.save')}
                    </button>
                    {dirty ? (
                      <button
                        className="admin-button admin-button-secondary"
                        disabled={save.isPending}
                        onClick={() => setDraft(null)}
                        type="button"
                      >
                        {t('panel.discard')}
                      </button>
                    ) : null}
                  </div>
                </div>
              </SettingsRow>
              <SettingsRow
                description={t('panel.previewDescription')}
                layout="stacked"
                title={t('panel.previewTitle')}
              >
                <SignaturePreview bodyMarkdown={value} identity={identity} />
              </SettingsRow>
            </SettingsGroup>

            <SignatureFieldsManager fields={loaded.fields} />
          </div>
        )
      }}
    </QueryState>
  )
}
