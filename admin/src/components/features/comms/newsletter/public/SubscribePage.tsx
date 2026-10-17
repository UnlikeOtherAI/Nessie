import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  newsletterSignupEmbedConfig,
  newsletterSignupPageWords,
  newsletterSignupScriptUrls,
  renderNewsletterSignupMarkup,
  type NewsletterSignupEmbedConfig,
  type NewsletterSignupFormPublic,
} from '@nessie/schemas'

import { signupOrigins } from '../signup/signup-model'
import { SignupFormMissing, readPublicSignupForm } from './subscribe-api'

/** Where the confirmation flow has got to, named in the address: nothing (the form), or one of its three landings. */
export type SubscribeOutcome = 'confirmed' | 'invalid' | 'sent'

type View = { form: NewsletterSignupFormPublic; kind: 'form' } | { kind: 'loading' | 'missing' | 'unreachable' }

declare global {
  /** The queue the embed script reads: configs pushed before it loads, and its own `push` once it has. */
  interface Window { nessieSignup?: NewsletterSignupEmbedConfig[] }
}

/**
 * The form as a website would hold it: the renderer's own markup, in the
 * form's language, with the embed script loaded the way any site loads it.
 * So the hosted page and the pasted snippet are one thing, and a visitor on
 * either gets the same words, the same checks and the same confirmation
 * email. A form that is not taking signups says so instead of its fields.
 */
const HostedForm = ({ form }: { form: NewsletterSignupFormPublic }) => {
  const origins = signupOrigins()
  // Nessie's own page has no site styles to inherit, so an unstyled form is drawn classic here.
  const shown = useMemo(() => ({ ...form, style: form.style === 'unstyled' ? 'classic' as const : form.style }), [form])
  const markup = useMemo(() => renderNewsletterSignupMarkup(shown, origins), [origins, shown])
  useEffect(() => {
    const queue: NewsletterSignupEmbedConfig[] = window.nessieSignup ?? []
    window.nessieSignup = queue
    queue.push(newsletterSignupEmbedConfig(shown))
    for (const src of newsletterSignupScriptUrls(shown, origins)) {
      if (document.querySelector(`script[src="${src}"]`)) continue
      const script = document.createElement('script')
      script.src = src
      script.async = true
      script.defer = true
      document.body.append(script)
    }
  }, [origins, shown])
  // The markup is the renderer's own, with every value escaped: the one place raw HTML is set on this page.
  return <div dangerouslySetInnerHTML={{ __html: markup }} />
}

export const SubscribePage = ({ email, formId, outcome }: {
  /** The address a plain post carried to the "almost finished" page, so it can be named. */
  email: string | null
  formId: string
  outcome: SubscribeOutcome | null
}) => {
  const { t } = useTranslation('commsNewsletter')
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setView({ kind: 'loading' })
    readPublicSignupForm(formId)
      .then((form) => { if (live) setView({ form, kind: 'form' }) })
      .catch((error: unknown) => { if (live) setView({ kind: error instanceof SignupFormMissing ? 'missing' : 'unreachable' }) })
    return () => { live = false }
  }, [attempt, formId])
  const form = view.kind === 'form' ? view.form : null
  useEffect(() => {
    if (form) document.title = `${form.title} · ${form.teamName}`
  }, [form])
  const words = form ? newsletterSignupPageWords(form) : null

  const landing = (title: string, lead: string) => (
    <div className="grid gap-3">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="text-sm text-[color:var(--tx2)]">{lead}</p>
    </div>
  )

  return (
    <main className="min-h-dvh bg-[color:var(--bg)] px-4 py-10 text-[color:var(--tx)]">
      <div className="mx-auto grid w-full max-w-xl gap-5">
        {view.kind === 'loading' ? (
          <p className="text-sm text-[color:var(--tx3)]" role="status">{t('public.loading')}</p>
        ) : view.kind === 'missing' ? (
          landing(t('public.invalid.lead'), t('forms.public.missing'))
        ) : view.kind === 'unreachable' ? (
          <div className="grid gap-3">
            <p className="text-sm">{t('public.unreachable')}</p>
            <button className="admin-button admin-button-secondary justify-self-start" onClick={() => setAttempt((count) => count + 1)}
              type="button">{t('actions.retry')}</button>
          </div>
        ) : !form || !words ? null : outcome === 'sent' ? (
          landing(words.sent(email ?? '').title, words.sent(email ?? '').lead)
        ) : outcome === 'confirmed' ? (
          landing(words.confirmed(email ?? '').title, words.confirmed(email ?? '').lead)
        ) : outcome === 'invalid' ? (
          landing(words.invalid.title, words.invalid.lead)
        ) : !form.accepting ? (
          landing(form.title, words.notAccepting)
        ) : (
          <HostedForm form={form} />
        )}
        {form ? <p className="text-xs text-[color:var(--tx3)]">{form.teamName}</p> : null}
      </div>
    </main>
  )
}
