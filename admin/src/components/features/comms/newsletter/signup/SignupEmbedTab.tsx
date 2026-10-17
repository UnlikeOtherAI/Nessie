import { useMemo } from 'react'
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
import { Section } from '../../../../shared/PageBody'
import { PublicFormEmbed } from '../../public-forms/PublicFormEmbed'
import { publicFormView, signupFormPath, signupOrigins } from './signup-model'

/**
 * The three ways the signup form reaches people, each generated from the
 * form as it stands, so a change on the Form tab is in the next copy.
 */
export const SignupEmbedTab = ({ form, teamName }: { form: NewsletterSignupForm; teamName: string }) => {
  const { t } = useTranslation('commsNewsletter')
  const origins = signupOrigins()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const view = useMemo(() => publicFormView(form, teamName, provider), [form, provider, teamName])
  const code = useMemo(() => renderNewsletterSignupEmbedCode(view, origins), [origins, view])
  const brief = useMemo(() => renderNewsletterSignupAssistantBrief(view, origins), [origins, view])
  return (
    <PublicFormEmbed
      after={(
        <Section description={t('forms.embed.flow.help')} title={t('forms.embed.flow.title')}>
          <ol className="grid list-decimal gap-1 pl-5 text-sm text-[color:var(--tx2)]">
            <li>{t('forms.embed.flow.step1')}</li>
            <li>{t('forms.embed.flow.step2', { sender: form.sender?.address ?? t('forms.embed.flow.noSender') })}</li>
            <li>{t('forms.embed.flow.step3', { list: t('forms.embed.flow.theList') })}</li>
          </ol>
        </Section>
      )}
      brief={brief}
      code={code}
      notice={form.blocked ? (
        <Notice role="alert" tone="warning">
          {t('forms.embed.blocked', { reason: t(`forms.blocked.${form.blocked}`) })}{' '}
          <Link className="underline" to={signupFormPath(form.id)}>{t('forms.embed.blockedLink')}</Link>
        </Notice>
      ) : null}
      pageUrl={newsletterSignupPageUrl(origins, form.id)}
      words={{
        assistant: {
          copy: t('forms.embed.assistant.copy'), help: t('forms.embed.assistant.help'),
          show: t('forms.embed.assistant.show'), title: t('forms.embed.assistant.title'),
        },
        code: {
          copy: t('forms.embed.copyCode'), help: t('forms.embed.code.help'),
          note: t(form.style === 'unstyled' ? 'forms.embed.code.unstyled' : 'forms.embed.code.styled'),
          title: t('forms.embed.code.title'),
        },
        copied: t('forms.embed.copied'),
        link: {
          help: t('forms.embed.link.help'), label: t('forms.embed.link.label'),
          open: t('forms.embed.link.open'), title: t('forms.embed.link.title'),
        },
      }}
    />
  )
}
