import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_PUBLIC_PATHS,
  NewsletterSignupFormPublicSchema,
  createApiResponseSchema,
  newsletterSignupEmbedConfig,
  newsletterSignupPageWords,
  newsletterSignupScriptUrls,
  renderNewsletterSignupMarkup,
  type NewsletterSignupFormPublic,
} from '@nessie/schemas'

import { PublicHostedPage, readPublicForm, type PublicFormOutcome } from '../../public-forms/HostedFormMount'

/** Where the confirmation flow has got to, named in the address: nothing (the form), or one of its three landings. */
export type SubscribeOutcome = PublicFormOutcome

const Envelope = createApiResponseSchema(NewsletterSignupFormPublicSchema)

const loadPublicSignupForm = (formId: string): Promise<NewsletterSignupFormPublic> =>
  readPublicForm(
    NEWSLETTER_SIGNUP_PUBLIC_PATHS.form(encodeURIComponent(formId)),
    (raw) => Envelope.parse(raw),
    'Signup form',
  )

export const SubscribePage = ({ email, formId, outcome }: {
  /** The address a plain post carried to the "almost finished" page, so it can be named. */
  email: string | null
  formId: string
  outcome: SubscribeOutcome | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const landingFor = useCallback((form: NewsletterSignupFormPublic, state: SubscribeOutcome | 'closed') => {
    const words = newsletterSignupPageWords(form)
    if (state === 'sent') return words.sent(email ?? '')
    if (state === 'confirmed') return words.confirmed(email ?? '')
    if (state === 'invalid') return form.accepting ? words.invalid : { title: words.invalid.title, lead: words.notAccepting }
    return { lead: words.notAccepting, title: form.title }
  }, [email])

  return (
    <PublicHostedPage
      formId={formId}
      landingFor={landingFor}
      load={loadPublicSignupForm}
      outcome={outcome}
      pagePath={NEWSLETTER_SIGNUP_PUBLIC_PATHS.page}
      renderConfig={newsletterSignupEmbedConfig}
      renderMarkup={renderNewsletterSignupMarkup}
      renderScripts={newsletterSignupScriptUrls}
      words={{
        loading: t('public.loading'),
        missingLead: t('forms.public.missing'),
        missingTitle: t('public.invalid.lead'),
        retry: t('actions.retry'),
        unreachable: t('public.unreachable'),
      }}
    />
  )
}
