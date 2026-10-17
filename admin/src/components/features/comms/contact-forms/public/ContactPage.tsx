import { useEffect, useMemo, useState } from 'react'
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

import { getBaseUrl } from '../../../../../lib/api-client'
import { signupOrigins } from '../../newsletter/signup/signup-model'
import { HostedFormMount, PublicFormLanding } from '../../public-forms/HostedFormMount'

/** Where a visitor has got to, named in the address: nothing (the form), or one of its landings. */
export type ContactOutcome = 'confirmed' | 'invalid' | 'sent'

/** The address names no form: it was deleted, or never was. Nothing more is known, by design. */
class ContactFormMissing extends Error {}

const Envelope = createApiResponseSchema(ContactFormPublicSchema)

/** The hosted page's one read. The visitor is nobody to Nessie, so the request carries nothing else. */
const readPublicContactForm = async (formId: string): Promise<ContactFormPublic> => {
  const response = await fetch(`${getBaseUrl()}${CONTACT_FORM_PUBLIC_PATHS.form(encodeURIComponent(formId))}`,
    { credentials: 'omit' })
  if (response.status === 404) throw new ContactFormMissing()
  if (!response.ok) throw new Error(`Contact form request failed: ${response.status}`)
  return Envelope.parse(await response.json()).data
}

type View = { form: ContactFormPublic; kind: 'form' } | { kind: 'loading' | 'missing' | 'unreachable' }

const HostedContactForm = ({ form }: { form: ContactFormPublic }) => {
  const origins = signupOrigins()
  // Nessie's own page has no site styles to inherit, so an unstyled form is drawn classic here.
  const shown = useMemo(() => ({ ...form, style: form.style === 'unstyled' ? 'classic' as const : form.style }), [form])
  const markup = useMemo(() => renderContactFormMarkup(shown, origins), [origins, shown])
  const config = useMemo(() => contactFormEmbedConfig(shown), [shown])
  const scripts = useMemo(() => contactFormScriptUrls(shown, origins), [origins, shown])
  return <HostedFormMount config={config} markup={markup} scripts={scripts} />
}

/**
 * `/contact/:formId`: the hosted contact form a team shares as a link, and
 * the pages a plain post and the marketing confirmation land on. Its words
 * are the form's own language, from the fixed table every renderer reads.
 */
export const ContactPage = ({ email, formId, outcome }: {
  email: string | null
  formId: string
  outcome: ContactOutcome | null
}) => {
  const { t } = useTranslation('contactForms')
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setView({ kind: 'loading' })
    readPublicContactForm(formId)
      .then((form) => { if (live) setView({ form, kind: 'form' }) })
      .catch((error: unknown) => { if (live) setView({ kind: error instanceof ContactFormMissing ? 'missing' : 'unreachable' }) })
    return () => { live = false }
  }, [attempt, formId])
  const form = view.kind === 'form' ? view.form : null
  useEffect(() => {
    if (form) document.title = `${form.title} · ${form.teamName}`
  }, [form])
  const words = form ? CONTACT_FORM_WORDS[form.language] : null
  const fill = (text: string) => fillContactFormWords(text, { email: email ?? '', team: form?.teamName ?? '' })

  return (
    <main className="min-h-dvh bg-[color:var(--bg)] px-4 py-10 text-[color:var(--tx)]">
      <div className="mx-auto grid w-full max-w-xl gap-5">
        {view.kind === 'loading' ? (
          <p className="text-sm text-[color:var(--tx3)]" role="status">{t('public.loading')}</p>
        ) : view.kind === 'missing' ? (
          <PublicFormLanding lead={t('public.missing')} title={t('public.missingTitle')} />
        ) : view.kind === 'unreachable' ? (
          <div className="grid gap-3">
            <p className="text-sm">{t('public.unreachable')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" onClick={() => setAttempt((count) => count + 1)}
              type="button">{t('actions.retry')}</button>
          </div>
        ) : !form || !words ? null : outcome === 'sent' ? (
          <PublicFormLanding lead={fill(words.sentPage.lead)} title={words.sentPage.title} />
        ) : outcome === 'confirmed' ? (
          <PublicFormLanding lead={fill(words.marketingConfirmedPage.lead)}
            title={words.marketingConfirmedPage.title} />
        ) : outcome === 'invalid' ? (
          <PublicFormLanding lead={fill(words.invalidPage.lead)} title={words.invalidPage.title} />
        ) : !form.accepting ? (
          <PublicFormLanding lead={words.notAcceptingPage.lead} title={form.title} />
        ) : (
          <HostedContactForm form={form} />
        )}
        {form ? <p className="text-xs text-[color:var(--tx3)]">{form.teamName}</p> : null}
      </div>
    </main>
  )
}
