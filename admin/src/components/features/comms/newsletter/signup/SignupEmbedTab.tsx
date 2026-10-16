import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  newsletterSignupPageUrl,
  renderNewsletterSignupAssistantBrief,
  renderNewsletterSignupEmbedCode,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { Notice } from '../../../../primitives/Notice'
import { CopyField } from '../../../../shared/CopyField'
import { Disclosure } from '../../../../shared/Disclosure'
import { Section } from '../../../../shared/PageBody'
import { publicFormView, signupFormPath, signupOrigins } from './signup-model'

/** Copies a text and says so for two seconds, as `CopyField` does; a failed copy leaves the text on screen. */
const CopyButton = ({ copiedLabel, label, primary = false, text }: {
  copiedLabel: string; label: string; primary?: boolean; text: string
}) => {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return undefined
    const timer = window.setTimeout(() => setCopied(false), 2_000)
    return () => window.clearTimeout(timer)
  }, [copied])
  const copy = useCallback(() => {
    void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false))
  }, [text])
  return (
    <button className={`admin-button ${primary ? 'admin-button-primary' : 'admin-button-secondary'} admin-button-compact`}
      onClick={copy} type="button">
      {copied ? copiedLabel : label}
    </button>
  )
}

const CodeBlock = ({ label, text }: { label: string; text: string }) => (
  <pre aria-label={label}
    className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border border-[color:var(--sep)] bg-[color:var(--overlay-weak)] p-3 font-mono text-xs leading-5 text-[color:var(--tx)]">
    {text}
  </pre>
)

/**
 * The three ways the form reaches people, each one copy: the snippet for a
 * website, the link for everywhere else, and the brief for a coding assistant
 * that wires it by hand. Every text is generated from the form as it stands,
 * so a change on the Form tab is in the next copy.
 */
export const SignupEmbedTab = ({ form, teamName }: { form: NewsletterSignupForm; teamName: string }) => {
  const { t } = useTranslation('commsNewsletter')
  const origins = signupOrigins()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const view = useMemo(() => publicFormView(form, teamName, provider), [form, provider, teamName])
  const code = useMemo(() => renderNewsletterSignupEmbedCode(view, origins), [origins, view])
  const brief = useMemo(() => renderNewsletterSignupAssistantBrief(view, origins), [origins, view])
  const pageUrl = newsletterSignupPageUrl(origins, form.id)
  return (
    <div className="grid gap-8">
      {form.blocked ? (
        <Notice role="alert" tone="warning">
          {t('forms.embed.blocked', { reason: t(`forms.blocked.${form.blocked}`) })}{' '}
          <Link className="underline" to={signupFormPath(form.id)}>{t('forms.embed.blockedLink')}</Link>
        </Notice>
      ) : null}
      <Section
        actions={<CopyButton copiedLabel={t('forms.embed.copied')} label={t('forms.embed.copyCode')} primary text={code} />}
        description={t('forms.embed.code.help')}
        title={t('forms.embed.code.title')}
      >
        <CodeBlock label={t('forms.embed.code.title')} text={code} />
        <p className="text-xs text-[color:var(--tx3)]">{t(form.style === 'unstyled' ? 'forms.embed.code.unstyled' : 'forms.embed.code.styled')}</p>
      </Section>
      <Section description={t('forms.embed.link.help')} title={t('forms.embed.link.title')}>
        <div className="flex flex-wrap items-end gap-3">
          <CopyField className="min-w-0 flex-1" label={t('forms.embed.link.label')} value={pageUrl} />
          <a className="admin-button admin-button-secondary admin-button-compact" href={pageUrl} rel="noreferrer" target="_blank">
            {t('forms.embed.link.open')}
          </a>
        </div>
      </Section>
      <Section
        actions={<CopyButton copiedLabel={t('forms.embed.copied')} label={t('forms.embed.assistant.copy')} text={brief} />}
        description={t('forms.embed.assistant.help')}
        title={t('forms.embed.assistant.title')}
      >
        <Disclosure label={t('forms.embed.assistant.show')}>
          <CodeBlock label={t('forms.embed.assistant.title')} text={brief} />
        </Disclosure>
      </Section>
      <Section description={t('forms.embed.flow.help')} title={t('forms.embed.flow.title')}>
        <ol className="grid list-decimal gap-1 pl-5 text-sm text-[color:var(--tx2)]">
          <li>{t('forms.embed.flow.step1')}</li>
          <li>{t('forms.embed.flow.step2', { sender: form.sender?.address ?? t('forms.embed.flow.noSender') })}</li>
          <li>{t('forms.embed.flow.step3', { list: t('forms.embed.flow.theList') })}</li>
        </ol>
      </Section>
    </div>
  )
}
