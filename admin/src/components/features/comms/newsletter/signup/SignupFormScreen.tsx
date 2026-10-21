import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import {
  NEWSLETTER_SIGNUP_LIMITS,
  newsletterSignupPageUrl,
  type NewsletterRecordRef,
  type NewsletterSignupForm,
} from '@nessie/schemas'

import { useContactLists } from '../../../../../facades/comms-contact-lists/hooks'
import { useNewsletterSenders } from '../../../../../facades/comms-newsletter/hooks'
import { useSignupForm, useSignupProperties, useUpdateSignupForm } from '../../../../../facades/comms-newsletter/signup-hooks'
import { useTitleRename } from '../../../../../hooks/useTitleRename'
import { useTabParam } from '../../../../../navigation/useTabParam'
import { TabBar } from '../../../../primitives/TabBar'
import { EmptyState } from '../../../../shared/EmptyState'
import { PageBody } from '../../../../shared/PageBody'
import type { PageHeaderAction } from '../../../../shared/page-header-action-types'
import { QueryState } from '../../../../shared/QueryState'
import { SaveStatus } from '../../../../shared/SaveStatus'
import { ScreenHeader } from '../../../../shared/ScreenHeader'
import { useNewsletterTeam } from '../email/useNewsletterTeam'
import { useNewsletterRefusal } from '../newsletter-errors'
import { DeleteSignupFormDialog } from './SignupFormDialogs'
import { SignupEmbedTab } from './SignupEmbedTab'
import { SignupFormSetup } from './SignupFormSetup'
import { FormStatusPill } from './SignupFormsTable'
import { FormInstallation } from './WebsiteChannels'
import { SignupsTab } from './SignupsTab'
import { signupOrigins } from './signup-model'

const TABS = ['form', 'embed', 'signups'] as const
type Tab = (typeof TABS)[number]

/**
 * One form, under three tabs: what it asks and how it looks, how it goes on a
 * site, and who came in through it. The title row is the team's own name for
 * it, renamed where it stands; under the rule, whether it takes signups and
 * how many people it has brought.
 */
const FormBody = ({ form, onDeleted, onOpenRecord }: {
  form: NewsletterSignupForm
  onDeleted: () => void
  onOpenRecord: (record: NewsletterRecordRef) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const refusal = useNewsletterRefusal()
  const update = useUpdateSignupForm()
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
    { href: newsletterSignupPageUrl(signupOrigins(), form.id), icon: 'link', id: 'open-page', kind: 'link',
      label: t('forms.openPage'), priority: 50, rel: 'noreferrer', target: '_blank' },
    { id: 'more', items: [{ id: 'delete', label: t('actions.delete'), onSelect: () => setDeleting(true) }],
      kind: 'menu', label: t('actions.more'), priority: 10 },
  ]
  return (
    <>
      <ScreenHeader actions={actions} onBack={() => undefined}
        rename={{ label: t('forms.rename.label'), maxLength: NEWSLETTER_SIGNUP_LIMITS.formNameCharacters, onRename: title.rename }}
        title={title.name} />
      <PageBody className="gap-5">
        <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx2)]">
          <FormStatusPill form={form} />
          <span>
            {form.blocked ? t(`forms.blocked.${form.blocked}`) : t('forms.standing', {
              added: form.counts.added, pending: form.counts.pending,
            })}
          </span>
          <span aria-hidden="true">·</span>
          <FormInstallation form={form} />
          <SaveStatus error={title.autosave.error ? refusal(title.autosave.error, t('forms.rename.failed')) : null}
            onRetry={title.autosave.retry} state={title.autosave.state} />
        </div>
        <TabBar
          ariaLabel={t('forms.tabsLabel')}
          items={TABS.map((value) => ({
            count: value === 'signups' ? form.counts.added + form.counts.confirmed + form.counts.pending + form.counts.blocked : undefined,
            label: t(`forms.tabs.${value}`), value,
          }))}
          onChange={setTab}
          value={tab}
        />
        {tab === 'signups' ? <SignupsTab form={form} onOpenRecord={onOpenRecord} />
          : tab === 'embed' ? <SignupEmbedTab form={form} teamName={team.name} /> : (
            <QueryState errorLabel={t('forms.setup.loadFailed')} loadingLabel={t('forms.setup.loading')} query={support}>
              {() => (
                <SignupFormSetup form={form} lists={lists.data ?? []} properties={properties.data ?? []}
                  senders={senders.data ?? []} teamName={team.name} />
              )}
            </QueryState>
          )}
      </PageBody>
      <DeleteSignupFormDialog form={deleting ? form : null} onClose={() => setDeleting(false)} onDeleted={onDeleted} />
    </>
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
  const form = useSignupForm(formId)
  if (!form.data) {
    const gone = form.error instanceof ApiClientError && form.error.status === 404
    return (
      <>
        <ScreenHeader onBack={onBack} title={t('home.titles.forms')} />
        <PageBody>
          {gone ? <EmptyState>{t('forms.notFound')}</EmptyState> : (
            <QueryState errorLabel={t('forms.loadFailedOne')} loadingLabel={t('forms.loadingOne')} query={form}>
              {() => null}
            </QueryState>
          )}
        </PageBody>
      </>
    )
  }
  // A form opened after another has its own fields to hold: nothing typed into one may land in the next.
  return <FormBody form={form.data} key={form.data.id} onDeleted={onDeleted} onOpenRecord={onOpenRecord} />
}
