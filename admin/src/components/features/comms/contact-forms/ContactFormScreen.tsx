import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { CONTACT_FORM_LIMITS, contactFormPageUrl, type ContactForm, type NewsletterRecordRef } from '@nessie/schemas'

import { useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useContactForm, useUpdateContactForm } from '../../../../facades/comms-contact-forms/hooks'
import { useNewsletterSenders } from '../../../../facades/comms-newsletter/hooks'
import { useSignupProperties } from '../../../../facades/comms-newsletter/signup-hooks'
import { useTitleRename } from '../../../../hooks/useTitleRename'
import { useTabParam } from '../../../../navigation/useTabParam'
import { Pill } from '../../../primitives/Pill'
import { TabBar } from '../../../primitives/TabBar'
import { EmptyState } from '../../../shared/EmptyState'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { SaveStatus } from '../../../shared/SaveStatus'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { useNewsletterTeam } from '../newsletter/email/useNewsletterTeam'
import { signupOrigins } from '../newsletter/signup/signup-model'
import { FormInstallation } from '../newsletter/signup/WebsiteChannels'
import { DeleteContactFormDialog } from './ContactFormDialogs'
import { ContactFormEmbedTab } from './ContactFormEmbedTab'
import { ContactFormSetup } from './ContactFormSetup'
import { ContactSubmissionsTab } from './ContactSubmissionsTab'
import { useContactFormRefusal } from './contact-form-errors'

const TABS = ['form', 'embed', 'messages'] as const
type Tab = (typeof TABS)[number]

/** Whether the form takes messages, as one word; the sentence beside it says why not. */
export const ContactFormStatusPill = ({ form }: { form: Pick<ContactForm, 'blocked'> }) => {
  const { t } = useTranslation('contactForms')
  return form.blocked
    ? <Pill height="control" radius="chip" tone="warning">{t('status.blocked')}</Pill>
    : <Pill height="control" radius="chip" tone="success">{t('status.open')}</Pill>
}

/**
 * One contact form under three tabs: what it asks and how it looks, how it
 * goes on a site, and the messages that came in through it. Under the title,
 * whether it takes messages, how many are unread, and where it is live.
 */
const FormBody = ({ form, onDeleted, onOpenRecord }: {
  form: ContactForm
  onDeleted: () => void
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('contactForms')
  const refusal = useContactFormRefusal()
  const update = useUpdateContactForm()
  const team = useNewsletterTeam(false)
  const lists = useContactLists()
  const senders = useNewsletterSenders()
  const properties = useSignupProperties()
  const [tab, setTab] = useTabParam<Tab>('tab', TABS, 'form', { clears: ['show', 'q'] })
  const [deleting, setDeleting] = useState(false)
  const title = useTitleRename(form.name, (name) => update.mutateAsync({ id: form.id, patch: { name } }))
  const support = {
    isError: lists.isError || senders.isError || properties.isError,
    isLoading: lists.isLoading || senders.isLoading || properties.isLoading,
    refetch: () => Promise.all([lists.refetch(), senders.refetch(), properties.refetch()]),
  }
  const actions: PageHeaderAction[] = [
    { href: contactFormPageUrl(signupOrigins(), form.id), icon: 'link', id: 'open-page', kind: 'link',
      label: t('openPage'), priority: 50, rel: 'noreferrer', target: '_blank' },
    { id: 'more', items: [{ id: 'delete', label: t('actions.delete'), onSelect: () => setDeleting(true) }],
      kind: 'menu', label: t('actions.more'), priority: 10 },
  ]
  return (
    <>
      <ScreenHeader actions={actions} onBack={() => undefined}
        rename={{ label: t('rename.label'), maxLength: CONTACT_FORM_LIMITS.formNameCharacters, onRename: title.rename }}
        title={title.name} />
      <PageBody className="gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <ContactFormStatusPill form={form} />
          <span>{form.blocked ? t(`blocked.${form.blocked}`) : t('standing', { count: form.counts.total, total: form.counts.total, unread: form.counts.unread })}</span>
          <span aria-hidden="true">·</span>
          <FormInstallation form={form} />
          <SaveStatus error={title.autosave.error ? refusal(title.autosave.error, t('rename.failed')) : null}
            onRetry={title.autosave.retry} state={title.autosave.state} />
        </div>
        <TabBar
          ariaLabel={t('tabsLabel')}
          items={TABS.map((value) => ({
            count: value === 'messages' && form.counts.unread > 0 ? form.counts.unread : undefined,
            label: t(`tabs.${value}`), value,
          }))}
          onChange={setTab}
          value={tab}
        />
        {tab === 'messages' ? <ContactSubmissionsTab form={form} onOpenRecord={onOpenRecord} />
          : tab === 'embed' ? <ContactFormEmbedTab form={form} teamName={team.name} /> : (
            <QueryState errorLabel={t('setup.loadFailed')} loadingLabel={t('setup.loading')} query={support}>
              {() => (
                <ContactFormSetup form={form} lists={lists.data ?? []} properties={properties.data ?? []}
                  senders={senders.data ?? []} teamName={team.name} />
              )}
            </QueryState>
          )}
      </PageBody>
      <DeleteContactFormDialog form={deleting ? form : null} onClose={() => setDeleting(false)} onDeleted={onDeleted} />
    </>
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
  const form = useContactForm(formId)
  if (!form.data) {
    const gone = form.error instanceof ApiClientError && form.error.status === 404
    return (
      <>
        <ScreenHeader onBack={onBack} title={t('title')} />
        <PageBody>
          {gone ? <EmptyState>{t('notFound')}</EmptyState> : (
            <QueryState errorLabel={t('loadFailedOne')} loadingLabel={t('loadingOne')} query={form}>{() => null}</QueryState>
          )}
        </PageBody>
      </>
    )
  }
  // A form opened after another has its own fields to hold: nothing typed into one may land in the next.
  return <FormBody form={form.data} key={form.data.id} onDeleted={onDeleted} onOpenRecord={onOpenRecord} />
}
