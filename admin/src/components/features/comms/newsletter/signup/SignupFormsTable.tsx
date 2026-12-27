import { useTranslation } from 'react-i18next'
import { newsletterSignupPageUrl, type CommsContactList, type NewsletterSignupForm } from '@nessie/schemas'

import { contactListName } from '../../../../../facades/comms-contact-lists/hooks'
import { Button } from '../../../../primitives/Button'
import { ActionMenuButton } from '../../../../shared/ActionMenuButton'
import { DataTable } from '../../../../shared/DataTable'
import { EmptyState } from '../../../../shared/EmptyState'
import { QueryState } from '../../../../shared/QueryState'
import { PublicFormStatusPill } from '../../public-forms/PublicFormScreenShell'
import { formatMoment } from '../newsletter-format'
import { signupOrigins, sortForms } from './signup-model'

/** Whether the form takes signups, as one word; the sentence beside it says why not. */
export const FormStatusPill = ({ form }: { form: Pick<NewsletterSignupForm, 'blocked'> }) => {
  const { t } = useTranslation('commsNewsletter')
  return <PublicFormStatusPill blocked={form.blocked} blockedLabel={t('forms.status.blocked')} openLabel={t('forms.status.open')} />
}

const RowMenu = ({ form, onDelete }: { form: NewsletterSignupForm; onDelete: (id: string) => void }) => {
  const { t } = useTranslation('commsNewsletter')
  return (
    <div onClick={(event) => event.stopPropagation()}>
      <ActionMenuButton
        className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]"
        items={[
          { id: 'open-page', iconName: 'link', kind: 'item', label: t('forms.openPage'),
            onSelect: () => window.open(newsletterSignupPageUrl(signupOrigins(), form.id), '_blank', 'noopener') },
          { kind: 'separator' },
          { destructive: true, id: 'delete', iconName: 'trash', kind: 'item', label: t('actions.delete'),
            onSelect: () => onDelete(form.id) },
        ]}
        label={t('table.actionsFor', { name: form.name })}
      />
    </div>
  )
}

/**
 * The team's signup forms, newest first. The name is the team's handle and
 * the title is what visitors read; the list is where people land; the
 * signups say how many are in, how many are still to confirm, and how many
 * are confirmed and waiting to be added; the status says whether the form
 * takes signups at all. A row opens the form.
 */
export const SignupFormsTable = ({ forms, lists, loading = false, onDelete, onOpen }: {
  forms: NewsletterSignupForm[]
  lists: readonly CommsContactList[] | undefined
  loading?: boolean
  onDelete: (id: string) => void
  onOpen: (id: string) => void
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const signups = (form: NewsletterSignupForm) => (
    <div className="grid gap-0.5">
      <div>{t('forms.table.inList', { count: form.counts.added })}</div>
      {form.counts.confirmed > 0 ? (
        <div className="text-xs text-[color:var(--info-text)]">{t('forms.table.toAdd', { count: form.counts.confirmed })}</div>
      ) : null}
      {form.counts.pending > 0 ? (
        <div className="text-xs text-[color:var(--tx3)]">{t('forms.table.pending', { count: form.counts.pending })}</div>
      ) : null}
      {form.counts.blocked > 0 ? (
        <div className="text-xs text-[color:var(--danger-text)]">{t('forms.table.blocked', { count: form.counts.blocked })}</div>
      ) : null}
    </div>
  )
  const status = (form: NewsletterSignupForm) => (
    <div className="flex flex-wrap items-center gap-2">
      <FormStatusPill form={form} />
      {form.blocked ? <span className="text-xs text-[color:var(--tx3)]">{t(`forms.blocked.${form.blocked}`)}</span> : null}
    </div>
  )
  return (
    <DataTable
      columns={[
        {
          header: t('forms.table.form'),
          key: 'name',
          render: (form) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{form.name}</div>
              <div className="truncate text-xs text-[color:var(--tx2)]">{form.title}</div>
              <div className="mt-1 grid gap-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                {status(form)}
                <div>{[contactListName(lists, form.listId, t('forms.table.noList')), t('forms.table.inList', {
                  count: form.counts.added,
                })].filter(Boolean).join(' · ')}</div>
              </div>
            </div>
          ),
        },
        {
          header: t('forms.table.list'),
          hideWhenNarrow: true,
          key: 'list',
          render: (form) => contactListName(lists, form.listId,
            <span className="text-[color:var(--danger-text)]">{t('forms.table.noList')}</span>),
        },
        { header: t('forms.table.signups'), hideWhenNarrow: true, key: 'signups', render: signups },
        { header: t('forms.table.status'), hideWhenNarrow: true, key: 'status', render: status },
        {
          header: t('forms.table.created'),
          hideWhenNarrow: true,
          key: 'created',
          render: (form) => <span className="text-[color:var(--tx2)]">{formatMoment(form.createdAt, locale)}</span>,
        },
        {
          compact: true,
          header: t('table.actions'),
          headerSrOnly: true,
          key: 'actions',
          render: (form) => <RowMenu form={form} onDelete={onDelete} />,
          width: '1px',
        },
      ]}
      expandable={false}
      label={t('forms.table.label')}
      loading={loading}
      onRowClick={(form) => onOpen(form.id)}
      rowActionLabel={(form) => t('table.open', { name: form.name })}
      rowKey={(form) => form.id}
      rows={forms}
    />
  )
}

/** Newsletter › Signup forms: the team's forms, or an empty state offering the first one. */
export const SignupFormsTab = ({ forms, lists, onCreate, onDelete, onOpen }: {
  forms: {
    data: NewsletterSignupForm[] | undefined
    isError: boolean
    isLoading: boolean
    refetch: () => Promise<unknown>
  }
  lists: readonly CommsContactList[] | undefined
  onCreate: () => void
  onDelete: (id: string) => void
  onOpen: (id: string) => void
}) => {
  const { t } = useTranslation('commsNewsletter')
  const rows = sortForms(forms.data ?? [])
  if (forms.data === undefined && !forms.isError) {
    return <SignupFormsTable forms={[]} lists={lists} loading onDelete={onDelete} onOpen={onOpen} />
  }
  return (
    <QueryState errorLabel={t('forms.loadFailed')} loadingLabel={t('forms.loading')} query={forms}>
      {() => rows.length === 0 ? (
        <EmptyState
          action={<Button compact onClick={onCreate} variant="primary">{t('forms.newForm')}</Button>}
          title={t('forms.firstTime.title')}
        >
          {t('forms.firstTime.body')}
        </EmptyState>
      ) : (
        <SignupFormsTable forms={rows} lists={lists} onDelete={onDelete} onOpen={onOpen} />
      )}
    </QueryState>
  )
}
