import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { NewsletterSignupFormStyle, NewsletterSignupOrigins } from '@nessie/schemas'

import { getBaseUrl } from '../../../../lib/api-client'
import { Button } from '../../../primitives/Button'
import { Skeleton } from '../../../primitives/Skeleton'
import { publicFormOrigins } from './public-form-model'

declare global {
  /** The queue the embed script reads: configs pushed before it loads, and its own `push` once it has. */
  interface Window { nessieSignup?: unknown[] }
}

/** The address names no form: it was deleted, or never was. Nothing more is known, by design. */
export class PublicFormMissing extends Error {}

export const readPublicForm = async <T,>(
  path: string,
  parse: (raw: unknown) => { data: T },
  label: string,
): Promise<T> => {
  const response = await fetch(`${getBaseUrl()}${path}`, { credentials: 'omit' })
  if (response.status === 404) throw new PublicFormMissing()
  if (!response.ok) throw new Error(`${label} request failed: ${response.status}`)
  return parse(await response.json()).data
}

/**
 * A public form on a Nessie page as a website would hold it: the renderer's
 * own markup, its config pushed to the embed script's queue, and the
 * scripts loaded the way any site loads them, each once.
 */
export const HostedFormMount = ({ config, markup, scripts }: {
  config: unknown
  /** The renderer's markup, every value escaped by it. */
  markup: string
  scripts: readonly string[]
}) => {
  useEffect(() => {
    const queue = window.nessieSignup ?? []
    window.nessieSignup = queue
    queue.push(config)
    for (const src of scripts) {
      if (document.querySelector(`script[src="${src}"]`)) continue
      const script = document.createElement('script')
      script.src = src
      script.async = true
      script.defer = true
      document.body.append(script)
    }
  }, [config, scripts])
  // The one place raw HTML is set on a hosted page: the renderer's own, escaped output.
  return <div dangerouslySetInnerHTML={{ __html: markup }} />
}

type Landing = { lead: string; title: string; formLink?: { title: string; to: string } }

export const PublicFormLanding = ({ formLink, lead, title }: Landing) => (
  <div className="grid gap-3">
    <h1 className="text-lg font-semibold">{title}</h1>
    {lead ? <p className="break-words text-sm text-[color:var(--tx2)]">{lead}</p> : null}
    {formLink ? (
      <Link className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start" to={formLink.to}>
        {formLink.title}
      </Link>
    ) : null}
  </div>
)

export type PublicFormOutcome = 'confirmed' | 'invalid' | 'sent'

type HostedFormBase = { accepting: boolean; id: string; style: NewsletterSignupFormStyle; title: string }
type ViewState<T> = { form: T; kind: 'form' } | { kind: 'loading' | 'missing' | 'unreachable' }

const HostedFormFrame = <T extends HostedFormBase>({
  form,
  renderConfig,
  renderMarkup,
  renderScripts,
}: {
  form: T
  renderConfig: (form: T) => unknown
  renderMarkup: (form: T, origins: NewsletterSignupOrigins) => string
  renderScripts: (form: T, origins: NewsletterSignupOrigins) => readonly string[]
}) => {
  const origins = publicFormOrigins()
  // Nessie's own page has no site styles to inherit, so an unstyled form is drawn classic here.
  const shown = useMemo(
    () => ({ ...form, style: form.style === 'unstyled' ? 'classic' as const : form.style }) as T,
    [form],
  )
  const markup = useMemo(() => renderMarkup(shown, origins), [origins, renderMarkup, shown])
  const config = useMemo(() => renderConfig(shown), [renderConfig, shown])
  const scripts = useMemo(() => renderScripts(shown, origins), [origins, renderScripts, shown])
  return <HostedFormMount config={config} markup={markup} scripts={scripts} />
}

/** Shared hosted page shell for public signup and contact forms. */
export const PublicHostedPage = <T extends HostedFormBase>({
  formId,
  landingFor,
  load,
  outcome,
  pagePath,
  renderConfig,
  renderMarkup,
  renderScripts,
  words,
}: {
  formId: string
  landingFor: (form: T, outcome: PublicFormOutcome | 'closed') => Pick<Landing, 'lead' | 'title'>
  load: (formId: string) => Promise<T>
  outcome: PublicFormOutcome | null
  pagePath: (formId: string) => string
  renderConfig: (form: T) => unknown
  renderMarkup: (form: T, origins: NewsletterSignupOrigins) => string
  renderScripts: (form: T, origins: NewsletterSignupOrigins) => readonly string[]
  words: { loading: string; missingLead: string; missingTitle: string; retry: string; unreachable: string }
}) => {
  const [view, setView] = useState<ViewState<T>>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setView({ kind: 'loading' })
    load(formId)
      .then((form) => { if (live) setView({ form, kind: 'form' }) })
      .catch((error: unknown) => {
        if (live) setView({ kind: error instanceof PublicFormMissing ? 'missing' : 'unreachable' })
      })
    return () => { live = false }
  }, [attempt, formId, load])

  const form = view.kind === 'form' ? view.form : null
  useEffect(() => {
    if (form) document.title = form.title
  }, [form])

  const landing = form && (outcome || !form.accepting) ? landingFor(form, outcome ?? 'closed') : null
  // An expired link can lead back to a fresh form, never carrying the address or confirmation token.
  const recovery = form && outcome === 'invalid' && form.accepting
    ? { formLink: { title: form.title, to: pagePath(form.id) } }
    : {}

  return (
    <main className="min-h-dvh bg-[color:var(--bg)] px-4 py-10 text-[color:var(--tx)]">
      <div className="mx-auto grid w-full max-w-xl gap-5">
        {view.kind === 'loading' ? (
          <Skeleton label={words.loading} variant="detail" />
        ) : view.kind === 'missing' ? (
          <PublicFormLanding lead={words.missingLead} title={words.missingTitle} />
        ) : view.kind === 'unreachable' ? (
          <div className="grid gap-3">
            <p className="text-sm">{words.unreachable}</p>
            <Button className="justify-self-start" onClick={() => setAttempt((count) => count + 1)}>
              {words.retry}
            </Button>
          </div>
        ) : !form ? null : landing ? (
          <PublicFormLanding {...landing} {...recovery} />
        ) : (
          <HostedFormFrame
            form={form}
            renderConfig={renderConfig}
            renderMarkup={renderMarkup}
            renderScripts={renderScripts}
          />
        )}
      </div>
    </main>
  )
}
