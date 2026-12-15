import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  CONTACT_FORM_LIMITS,
  contactFormPageUrl,
  renderContactFormAssistantBrief,
  renderContactFormEmbedCode,
  type ContactForm,
  type NewsletterRecordRef,
} from '@nessie/schemas'

import { useContactForm, useUpdateContactForm } from '../../../../facades/comms-contact-forms/hooks'
import { useNewsletterSettings } from '../../../../facades/comms-newsletter/hooks'
import { PublicFormEmbed } from '../public-forms/PublicFormEmbed'
import { PublicFormScreenShell, PublicFormStatusPill } from '../public-forms/PublicFormScreenShell'
import { publicFormOrigins } from '../public-forms/public-form-model'
import { DeleteContactFormDialog } from './ContactFormDialogs'
import { ContactFormSetup } from './ContactFormSetup'
import { ContactSubmissionsTab } from './ContactSubmissionsTab'
import { useContactFormRefusal } from './contact-form-errors'
import { contactFormPath, publicContactView } from './contact-form-model'

/** Whether the form takes messages, as one word; the sentence beside it says why not. */
export const ContactFormStatusPill = ({ form }: { form: Pick<ContactForm, 'blocked'> }) => {
  const { t } = useTranslation('contactForms')
  return <PublicFormStatusPill blocked={form.blocked} blockedLabel={t('status.blocked')} openLabel={t('status.open')} />
}

const ContactEmbedView = ({ form }: { form: ContactForm }) => {
  const { t } = useTranslation('contactForms')
  const origins = publicFormOrigins()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const view = useMemo(() => publicContactView(form, provider), [form, provider])
  const code = useMemo(() => renderContactFormEmbedCode(view, origins), [origins, view])
  const brief = useMemo(() => renderContactFormAssistantBrief(view, origins), [origins, view])
  return (
    <PublicFormEmbed
      blocked={form.blocked ? {
        linkLabel: t('embed.blockedLink'),
        message: t(`blocked.${form.blocked}`),
        to: contactFormPath(form.id),
      } : null}
      brief={brief}
      code={code}
      flow={{
        help: t('embed.flow.help'),
        steps: [
          t('embed.flow.step1'),
          form.notify ? t('embed.flow.step2', { mailbox: form.notify.address }) : t('embed.flow.step2None'),
          t('embed.flow.step3'),
        ],
        title: t('embed.flow.title'),
      }}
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

/** A form that is not the team's, or was deleted, is simply not there. */
export const ContactFormScreen = ({ formId, onBack, onDeleted, onOpenRecord }: {
  formId: string
  onBack: () => void
  onDeleted: () => void
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const form = useContactForm(formId)
  const update = useUpdateContactForm()
  return (
    <PublicFormScreenShell
      fallbackTitle={t('title')}
      formatError={refusal}
      loadFailedLabel={t('loadFailedOne')}
      loadingLabel={t('loadingOne')}
      maxNameLength={CONTACT_FORM_LIMITS.formNameCharacters}
      notFoundLabel={t('notFound')}
      onBack={onBack}
      pageUrl={(current) => contactFormPageUrl(publicFormOrigins(), current.id)}
      query={form}
      recordsCount={(current) => (current.counts.unread > 0 ? current.counts.unread : undefined)}
      recordsTab="messages"
      renameMutation={update}
      renderDeleteDialog={(current, open, onClose) => (
        <DeleteContactFormDialog form={open ? current : null} onClose={onClose} onDeleted={onDeleted} />
      )}
      renderEmbed={(current) => <ContactEmbedView form={current} />}
      renderRecords={(current) => <ContactSubmissionsTab form={current} onOpenRecord={onOpenRecord} />}
      renderSetup={(current, { lists, properties, senders }) => (
        <ContactFormSetup form={current} lists={lists} properties={properties} senders={senders} />
      )}
      standing={(current) => (current.blocked
        ? t(`blocked.${current.blocked}`)
        : t('standing', { count: current.counts.total, total: current.counts.total, unread: current.counts.unread }))}
      statusPill={(current) => <ContactFormStatusPill form={current} />}
      words={{
        deleteAction: t('actions.delete'),
        moreAction: t('actions.more'),
        openPage: t('openPage'),
        renameFailed: t('rename.failed'),
        renameLabel: t('rename.label'),
        setupLoadFailed: t('setup.loadFailed'),
        setupLoading: t('setup.loading'),
        tabLabels: { embed: t('tabs.embed'), form: t('tabs.form'), messages: t('tabs.messages') },
        tabsLabel: t('tabsLabel'),
      }}
    />
  )
}
