import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsContactList, ContactForm } from '@nessie/schemas'

import { contactListName, useContactLists } from '../../../../facades/comms-contact-lists/hooks'
import { useContactForms } from '../../../../facades/comms-contact-forms/hooks'
import { DataTable } from '../../../shared/DataTable'
import { EmptyState } from '../../../shared/EmptyState'
import { PageBody } from '../../../shared/PageBody'
import type { PageHeaderAction } from '../../../shared/page-header-action-types'
import { QueryState } from '../../../shared/QueryState'
import { ScreenHeader } from '../../../shared/ScreenHeader'
import { ContactListsError } from '../contacts/ContactListField'
import { installedSite } from '../newsletter/signup/WebsiteChannels'
import { NewContactFormDialog } from './ContactFormDialogs'
import { ContactFormStatusPill } from './ContactFormScreen'
import { sortContactForms } from './contact-form-model'

const FormsTable = ({ forms, lists, loading = false, onOpen }: {
  forms: ContactForm[]
  lists: readonly CommsContactList[] | undefined
  loading?: boolean
  onOpen: (id: string) => void
}) => {
  const { t } = useTranslation('contactForms')
  return (
    <DataTable
      columns={[
        {
          header: t('table.form'),
          key: 'form',
          render: (form) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{form.name}</div>
              <div className="truncate text-xs text-[color:var(--tx2)]">{form.title}</div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)] @3xl:hidden">
                <ContactFormStatusPill form={form} />
                <span>{t('table.messages', { count: form.counts.total })}</span>
              </div>
            </div>
          ),
        },
        {
          header: t('table.list'),
          hideWhenNarrow: true,
          key: 'list',
          render: (form) => (
            <span className="text-[color:var(--tx2)]">{contactListName(lists, form.listId, t('table.noList'))}</span>
          ),
        },
        {
          header: t('table.messagesHeader'),
          hideWhenNarrow: true,
          key: 'messages',
          render: (form) => (
            <div className="grid text-[color:var(--tx2)]">
              <span>{t('table.messages', { count: form.counts.total })}</span>
              {form.counts.unread > 0 ? (
                <span className="text-xs font-semibold text-[color:var(--tx)]">{t('table.unread', { count: form.counts.unread })}</span>
              ) : null}
            </div>
          ),
        },
        {
          header: t('table.live'),
          hideWhenNarrow: true,
          key: 'live',
          render: (form) => (
            <span className="text-[color:var(--tx2)]">
              {form.installation ? installedSite(form.installation.origins[0] ?? '') : t('table.notLive')}
            </span>
          ),
        },
        {
          header: t('table.status'),
          hideWhenNarrow: true,
          key: 'status',
          render: (form) => <ContactFormStatusPill form={form} />,
        },
      ]}
      expandable={false}
      label={t('table.label')}
      loading={loading}
      onRowClick={(form) => onOpen(form.id)}
      rowActionLabel={(form) => t('table.open', { name: form.name })}
      rowKey={(form) => form.id}
      rows={forms}
    />
  )
}

/**
 * Clients › Contacts › Contact forms: every form the team has put on a site,
 * newest first, each with the list it fills and its messages. New contact
 * form is the screen's one primary action. With none yet, the page says
 * what a contact form does and offers the first one.
 */
export const ContactFormsHome = ({ onOpen }: { onOpen: (id: string) => void }) => {
  const { t } = useTranslation('contactForms')
  const forms = useContactForms()
  const lists = useContactLists()
  const [creating, setCreating] = useState(false)
  const actions: PageHeaderAction[] = [{
    icon: 'plus', id: 'new-form', label: t('newForm'), onSelect: () => setCreating(true), primary: true, priority: 100,
  }]
  const rows = sortContactForms(forms.data ?? [])
  return (
    <>
      <ScreenHeader actions={actions} title={t('title')} />
      <PageBody className="gap-5">
        {!creating ? <ContactListsError query={lists} /> : null}
        {forms.data === undefined && !forms.isError ? <FormsTable forms={[]} lists={[]} loading onOpen={onOpen} /> : (
          <QueryState errorLabel={t('loadFailed')} loadingLabel={t('loading')} query={forms}>
            {() => rows.length === 0 ? (
              <EmptyState
                action={(
                  <button className="admin-button admin-button-primary admin-button-compact" onClick={() => setCreating(true)}
                    type="button">{t('newForm')}</button>
                )}
                title={t('firstTime.title')}
              >
                {t('firstTime.body')}
              </EmptyState>
            ) : <FormsTable forms={rows} lists={lists.isSuccess ? lists.data : undefined} onOpen={onOpen} />}
          </QueryState>
        )}
      </PageBody>
      {creating ? (
        <NewContactFormDialog lists={lists} onClose={() => setCreating(false)}
          onCreated={(id) => { setCreating(false); onOpen(id) }} />
      ) : null}
    </>
  )
}
