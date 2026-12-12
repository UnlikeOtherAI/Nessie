import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CONTACT_FORM_PUBLIC_PATHS,
  CONTACT_FORM_WORDS,
  ContactFormPublicSchema,
  contactFormEmbedConfig,
  contactFormScriptUrls,
  createApiResponseSchema,
  fillContactFormWords,
  renderContactFormMarkup,
  type ContactFormPublic,
} from '@nessie/schemas'

import { PublicHostedPage, readPublicForm, type PublicFormOutcome } from '../../public-forms/HostedFormMount'

/** Where a visitor has got to, named in the address: nothing (the form), or one of its landings. */
export type ContactOutcome = PublicFormOutcome

const Envelope = createApiResponseSchema(ContactFormPublicSchema)

const loadPublicContactForm = (formId: string): Promise<ContactFormPublic> =>
  readPublicForm(
    CONTACT_FORM_PUBLIC_PATHS.form(encodeURIComponent(formId)),
    (raw) => Envelope.parse(raw),
    'Contact form',
  )

/** `/contact/:formId`: the hosted contact form a team shares as a link. */
export const ContactPage = ({ email, formId, outcome }: {
  email: string | null
  formId: string
  outcome: ContactOutcome | null
}) => {
  const { t } = useTranslation('contactForms')
  const landingFor = useCallback((form: ContactFormPublic, state: ContactOutcome | 'closed') => {
    const words = CONTACT_FORM_WORDS[form.language]
    const fill = (text: string) => fillContactFormWords(text, { email: email ?? '', team: form.brandName })
    if (state === 'sent') return { lead: fill(words.sentPage.lead), title: words.sentPage.title }
    if (state === 'confirmed') return { lead: fill(words.marketingConfirmedPage.lead), title: words.marketingConfirmedPage.title }
    if (state === 'invalid') return { lead: fill(words.invalidPage.lead), title: words.invalidPage.title }
    return { lead: words.notAcceptingPage.lead, title: form.title }
  }, [email])

  return (
    <PublicHostedPage
      formId={formId}
      landingFor={landingFor}
      load={loadPublicContactForm}
      outcome={outcome}
      renderConfig={contactFormEmbedConfig}
      renderMarkup={renderContactFormMarkup}
      renderScripts={contactFormScriptUrls}
      words={{
        loading: t('public.loading'),
        missingLead: t('public.missing'),
        missingTitle: t('public.missingTitle'),
        retry: t('actions.retry'),
        unreachable: t('public.unreachable'),
      }}
    />
  )
}
