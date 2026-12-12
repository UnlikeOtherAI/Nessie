import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  newsletterSignupPageUrl,
  renderNewsletterSignupAssistantBrief,
  renderNewsletterSignupEmbedCode,
  type NewsletterRecordRef,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import { useNewsletterSettings } from '../../../../../facades/comms-newsletter/hooks'
import { useSignupForm, useUpdateSignupForm } from '../../../../../facades/comms-newsletter/signup-hooks'
import { PublicFormEmbed } from '../../public-forms/PublicFormEmbed'
import { PublicFormScreenShell } from '../../public-forms/PublicFormScreenShell'
import { publicFormOrigins } from '../../public-forms/public-form-model'
import { useNewsletterRefusal } from '../newsletter-errors'
import { DeleteSignupFormDialog } from './SignupFormDialogs'
import { SignupFormSetup } from './SignupFormSetup'
import { FormStatusPill } from './SignupFormsTable'
import { SignupsTab } from './SignupsTab'
import { publicFormView, signupFormPath } from './signup-model'

const SignupEmbedView = ({ form }: { form: NewsletterSignupForm }) => {
  const { t } = useTranslation('commsNewsletter')
  const origins = publicFormOrigins()
  const provider = useNewsletterSettings().data?.challenge ?? null
  const view = useMemo(() => publicFormView(form, provider), [form, provider])
  const code = useMemo(() => renderNewsletterSignupEmbedCode(view, origins), [origins, view])
  const brief = useMemo(() => renderNewsletterSignupAssistantBrief(view, origins), [origins, view])
  return (
    <PublicFormEmbed
      blocked={form.blocked ? {
        linkLabel: t('forms.embed.blockedLink'),
        message: t('forms.embed.blocked', { reason: t(`forms.blocked.${form.blocked}`) }),
        to: signupFormPath(form.id),
      } : null}
      brief={brief}
      code={code}
      flow={{
        help: t('forms.embed.flow.help'),
        steps: [
          t('forms.embed.flow.step1'),
          t('forms.embed.flow.step2', { sender: form.sender?.address ?? t('forms.embed.flow.noSender') }),
          t('forms.embed.flow.step3', { list: t('forms.embed.flow.theList') }),
        ],
        title: t('forms.embed.flow.title'),
      }}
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

/** A form that is not the team's, or was deleted, is simply not there. */
export const SignupFormScreen = ({ formId, onBack, onDeleted, onOpenRecord }: {
  formId: string
  onBack: () => void
  onDeleted: () => void
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const form = useSignupForm(formId)
  const update = useUpdateSignupForm()
  return (
    <PublicFormScreenShell
      fallbackTitle={t('home.titles.forms')}
      formatError={refusal}
      loadFailedLabel={t('forms.loadFailedOne')}
      loadingLabel={t('forms.loadingOne')}
      maxNameLength={NEWSLETTER_SIGNUP_LIMITS.formNameCharacters}
      notFoundLabel={t('forms.notFound')}
      onBack={onBack}
      pageUrl={(current) => newsletterSignupPageUrl(publicFormOrigins(), current.id)}
      query={form}
      recordsCount={(current) =>
        current.counts.added + current.counts.confirmed
          + current.counts.pending + current.counts.blocked}
      recordsTab="signups"
      renameMutation={update}
      renderDeleteDialog={(current, open, onClose) => (
        <DeleteSignupFormDialog form={open ? current : null} onClose={onClose} onDeleted={onDeleted} />
      )}
      renderEmbed={(current) => <SignupEmbedView form={current} />}
      renderRecords={(current) => <SignupsTab form={current} onOpenRecord={onOpenRecord} />}
      renderSetup={(current, { lists, properties, senders }) => (
        <SignupFormSetup form={current} lists={lists} properties={properties} senders={senders} />
      )}
      setupLoadingVariant="detail"
      standing={(current) => (current.blocked
        ? t(`forms.blocked.${current.blocked}`)
        : t('forms.standing', { added: current.counts.added, pending: current.counts.pending }))}
      statusPill={(current) => <FormStatusPill form={current} />}
      words={{
        deleteAction: t('actions.delete'),
        moreAction: t('actions.more'),
        openPage: t('forms.openPage'),
        renameFailed: t('forms.rename.failed'),
        renameLabel: t('forms.rename.label'),
        setupLoadFailed: t('forms.setup.loadFailed'),
        setupLoading: t('forms.setup.loading'),
        tabLabels: { embed: t('forms.tabs.embed'), form: t('forms.tabs.form'), signups: t('forms.tabs.signups') },
        tabsLabel: t('forms.tabsLabel'),
      }}
    />
  )
}
