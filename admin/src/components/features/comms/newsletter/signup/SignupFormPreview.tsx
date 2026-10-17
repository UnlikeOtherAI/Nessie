import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  renderNewsletterSignupPreviewDocument,
  type NewsletterChallengeSettings,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import { PublicFormPreview } from '../../public-forms/PublicFormPreview'
import { publicFormView, signupOrigins } from './signup-model'

/**
 * The signup form as a visitor will see it. What is pictured is the thing
 * itself, the same markup the embed code carries and the hosted page shows,
 * so a change to a label, a field or the look is seen here as it is made.
 */
export const SignupFormPreview = ({ form, provider, teamName }: {
  form: NewsletterSignupForm
  /** The team's managed challenge provider, whose widget the preview draws when the form asks for it. */
  provider: NewsletterChallengeSettings | null
  teamName: string
}) => {
  const { t } = useTranslation('commsNewsletter')
  const html = useMemo(
    () => renderNewsletterSignupPreviewDocument(publicFormView(form, teamName, provider), signupOrigins()),
    [form, provider, teamName],
  )
  return <PublicFormPreview frameTitle={t('forms.preview.frame')} html={html} note={t('forms.preview.note')}
    title={t('forms.preview.title')} />
}
