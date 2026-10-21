import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import {
  contactFormPageUrl,
  renderContactFormAssistantBrief,
  renderContactFormEmbedCode,
  type ContactForm,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { Notice } from '../../../primitives/Notice'
import { Section } from '../../../shared/PageBody'
import { signupOrigins } from '../newsletter/signup/signup-model'
import { PublicFormEmbed } from '../public-forms/PublicFormEmbed'
import { contactFormPath, publicContactView } from './contact-form-model'

/** The three ways the contact form reaches people, each generated from the form as it stands. */
export const ContactFormEmbedTab = ({ form, teamName }: { form: ContactForm; teamName: string }) => {
  const { t } = useTranslation('contactForms')
  const origins = signupOrigins()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const view = useMemo(() => publicContactView(form, teamName, provider), [form, provider, teamName])
  const code = useMemo(() => renderContactFormEmbedCode(view, origins), [origins, view])
  const brief = useMemo(() => renderContactFormAssistantBrief(view, origins), [origins, view])
  return (
    <PublicFormEmbed
      after={(
        <Section description={t('embed.flow.help')} title={t('embed.flow.title')}>
          <ol className="grid list-decimal gap-1 pl-5 text-sm text-[color:var(--tx2)]">
            <li>{t('embed.flow.step1')}</li>
            <li>{form.notify ? t('embed.flow.step2', { mailbox: form.notify.address }) : t('embed.flow.step2None')}</li>
            <li>{t('embed.flow.step3')}</li>
          </ol>
        </Section>
      )}
      brief={brief}
      code={code}
      notice={form.blocked ? (
        <Notice role="alert" tone="warning">
          {t(`blocked.${form.blocked}`)}{' '}
          <Link className="underline" to={contactFormPath(form.id)}>{t('embed.blockedLink')}</Link>
        </Notice>
      ) : null}
      pageUrl={contactFormPageUrl(origins, form.id)}
      words={{
        assistant: {
          copy: t('embed.assistant.copy'), help: t('embed.assistant.help'), show: t('embed.assistant.show'),
          title: t('embed.assistant.title'),
        },
        code: {
          copy: t('embed.code.copy'), help: t('embed.code.help'),
          note: t(form.style === 'unstyled' ? 'embed.code.unstyled' : 'embed.code.styled'), title: t('embed.code.title'),
        },
        copied: t('embed.copied'),
        link: { help: t('embed.link.help'), label: t('embed.link.label'), open: t('embed.link.open'), title: t('embed.link.title') },
      }}
    />
  )
}
