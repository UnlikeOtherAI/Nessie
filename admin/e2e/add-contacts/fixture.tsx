import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import type { CommsContactListRow, CrmField, CrmObject } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { BrowserRouter, useLocation } from 'react-router-dom'
import {
  AddContactsDialog, type AddContactsDialogProps, type AddOutcome, type ReadRequest,
} from '../../src/components/features/comms/add-contacts/AddContactsDialog'
import type {
  ContactList, FoundPeople, FoundPerson, ListChoice,
} from '../../src/components/features/comms/add-contacts/add-contacts-model'
import type { ImportConnections } from '../../src/components/features/comms/add-contacts/ImportSourcePanel'
import { ContactsTable } from '../../src/components/features/comms/contacts/ContactsTable'
import { NewListDialog } from '../../src/components/features/comms/contacts/NewListDialog'
import { CrmRecordForm } from '../../src/components/features/comms/crm-records/CrmRecordForm'
import { EmptyState } from '../../src/components/shared/EmptyState'
import { ListToolbar } from '../../src/components/shared/ListToolbar'
import { PageBody } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import '../../src/styles.css'

/**
 * Contacts, its sidebar and the Add contacts dialog over mock data: the same
 * components the routed page fills from the API. Switches, all in the query string:
 *   page=contacts|list      the page behind the dialog; `listId=l1|l2|l3` picks the list (l3 is empty)
 *   lists=0|3               how many lists the reader keeps
 *   newlist=1               the New list dialog open
 *   add=1                   the Add contacts dialog open
 *   way=hand|import|paste   which way is chosen
 *   source=file|linkedin|mailchimp|hubspot
 *   connected=1             Mailchimp connected; `hubspot=none|crm` for a team without HubSpot, or whose CRM it is
 *   file=1                  a file already chosen
 *   step=choose|reading|review|adding|done
 *   found=N                 how many people the reading found (48 for a file, 4 for text unless said)
 *   list=none|existing|new|taken  what the list chooser holds; taken names a list that already exists
 *   fail=read|add|some      a reading that failed, an add that failed, or three people who could not be added
 *   theme=<id>              a built-in theme; the product default, nessie, when absent
 */

const TEAM_ID = 'bbbbbbbb-0000-4000-8000-000000000001'
const FIRST = ['Jana', 'Marek', 'Petra', 'Tomáš', 'Lucie', 'Martin', 'Eva', 'Jakub', 'Anna', 'Pavel', 'Hana', 'Ondřej',
  'Tereza', 'Jiří', 'Klára', 'Lukáš', 'Monika', 'Filip', 'Veronika', 'Adam', 'Sarah', 'James', 'Emily', 'Oliver']
const LAST = ['Nováková', 'Svoboda', 'Dvořáková', 'Černý', 'Procházková', 'Kučera', 'Veselá', 'Horák', 'Němcová',
  'Marek', 'Pokorná', 'Pospíšil', 'Hájková', 'Král', 'Jelínková', 'Růžička', 'Benešová', 'Fiala', 'Sedláčková',
  'Doležal', 'Whitfield', 'Okafor', 'Lindqvist', 'Brennan']
const COMPANIES = ['Acme s.r.o.', 'Brno Robotics', 'Czech Coffee Co.', 'Delta Design', 'Elán Studio', 'Fortuna Travel',
  'Granit Build', 'Helios Energy', 'Ivory Press', 'Juno Labs']
const LISTS: ContactList[] = [
  { count: 48, id: 'l1', name: 'Spring newsletter' },
  { count: 12, id: 'l2', name: 'Prague leads' },
  { count: 0, id: 'l3', name: 'Trade fair 2026' },
]
const ascii = (value: string) => value.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '')

/** People a reading found: deterministic, so a picture is the same picture tomorrow. */
const foundPeople = (
  count: number, sourceLabel: string, options: { columns?: boolean; dropped?: number } = {},
): FoundPeople => ({
  columns: options.columns ? [
    { field: 'Name', header: 'First Name” + “Last Name' }, { field: 'Email', header: 'Email Address' },
    { field: 'Phone', header: 'Mobile' }, { field: 'Company', header: 'Company' },
  ] : undefined,
  dropped: options.dropped ?? 0,
  people: Array.from({ length: count }, (_, index): FoundPerson => {
    const first = FIRST[index % FIRST.length]!
    const last = LAST[(index * 7 + Math.floor(index / FIRST.length)) % LAST.length]!
    const company = COMPANIES[index % COMPANIES.length]!
    return {
      company: index % 5 === 4 ? undefined : company,
      email: index % 13 === 7 ? undefined : `${ascii(first)}.${ascii(last)}@${ascii(company.split(' ')[0] ?? 'example')}.cz`,
      existing: index % 9 === 3,
      id: `p${index}`,
      name: `${first} ${last}`,
      phone: index % 7 === 2 ? undefined : `+420 ${600 + (index % 100)} ${String(100 + index * 37 % 900).padStart(3, '0')} ${String(index * 53 % 1000).padStart(3, '0')}`,
    }
  }),
  sourceLabel,
})

/** The team's own contacts, as the page behind the dialog lists them. */
const contactRows = (count: number): CommsContactListRow[] => Array.from({ length: count }, (_, index) => {
  const person = foundPeople(count, '').people[index]!
  const id = `cccccccc-0000-4000-8000-${String(index).padStart(12, '0')}`
  return {
    channels: [], email: person.email ?? null, hasOpenSuggestion: false, id, identityCount: 1, kind: 'contact',
    label: person.name, lastSeenAt: '2026-10-10T09:00:00.000Z', lifecycle: index % 3 === 0 ? 'Lead' : null,
    openConversations: 0, phone: person.phone ?? null, pictureUrl: null, providers: [], recordLink: null, seed: id,
    teamId: TEAM_ID,
  }
})

const field = (key: string, label: string, type: CrmField['type'], extra: Partial<CrmField> = {}): CrmField => ({
  archivable: false, custom: false, description: '', hasDefault: false, key, label, multiple: false, options: [],
  readOnly: false, required: false, type, ...extra,
})
/** The CRM's contact as the By-hand form reads it: the standard template's people object. */
const SCHEMA: CrmObject = {
  authorityId: 'authority', authorityVersion: '1', canConfigure: true, kind: 'contacts', nameField: 'name',
  objectId: 'person', objectType: 'person', provider: 'deepcrm', schemaVersion: '1', teamId: TEAM_ID,
  fields: [
    field('name', 'Name', 'personal_name', { required: true }),
    field('emails', 'Emails', 'email', { multiple: true }),
    field('phones', 'Phones', 'phone', { multiple: true }),
    field('company', 'Company', 'text'),
    field('title', 'Job title', 'text'),
    field('lifecycle_stage', 'Lifecycle stage', 'select', { hasDefault: true, options: [
      { label: 'Lead', value: 'lead' }, { label: 'Prospect', value: 'prospect' }, { label: 'Customer', value: 'customer' },
    ] }),
    field('linkedin', 'LinkedIn', 'url', { group: 'links', groupLabel: 'Links' }),
    field('website', 'Website', 'url', { group: 'links', groupLabel: 'Links' }),
    field('notes', 'Notes', 'textarea', { group: 'notes', groupLabel: 'Notes' }),
  ],
}

const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms) })

const Fixture = () => {
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const { t: comms } = useTranslation('comms')
  const { t } = useTranslation('commsCrm')
  const { controller } = useClientsMenuExpansion()
  const [lists, setLists] = useState<ContactList[]>(params.get('lists') === '0' ? [] : LISTS)
  const [openedList, setOpenedList] = useState<string | null>(
    params.get('page') === 'list' ? params.get('listId') ?? 'l1' : null,
  )
  const [adding, setAdding] = useState(params.get('add') === '1')
  const [creatingList, setCreatingList] = useState(params.get('newlist') === '1')
  const [connections, setConnections] = useState<ImportConnections>({
    hubspot: params.get('hubspot') === 'none' || params.get('hubspot') === 'crm' ? null : {
      account: 'acme.hubspot.com',
      choices: [{ count: 212, id: 'h1', name: 'Webinar sign-ups' }, { count: 58, id: 'h2', name: 'Partners' }],
    },
    hubspotIsCrm: params.get('hubspot') === 'crm',
    mailchimp: params.get('connected') === '1' ? {
      account: 'hello@acme.cz',
      choices: [{ count: 1840, id: 'a1', name: 'Newsletter' }, { count: 96, id: 'a2', name: 'Workshop alumni' }],
    } : null,
  })
  const way = params.get('way') === 'import' ? 'import' : params.get('way') === 'paste' ? 'paste' : 'hand'
  const fail = params.get('fail')
  const countParam = Number(params.get('found'))
  const found = (request: ReadRequest): FoundPeople => {
    const count = Number.isInteger(countParam) && params.has('found') ? countParam : request.kind === 'text' ? 4 : 48
    if (request.kind === 'file') return foundPeople(count, request.file.name, { columns: true, dropped: count > 10 ? 3 : 0 })
    if (request.kind === 'text') return foundPeople(count, t('add.theText'))
    if (request.kind === 'mailchimp') {
      return foundPeople(count, connections.mailchimp?.choices.find((row) => row.id === request.audienceId)?.name ?? 'Mailchimp')
    }
    return foundPeople(count, 'HubSpot')
  }
  const step = (['reading', 'review', 'adding', 'done'] as const).find((value) => value === params.get('step'))
  const file = params.get('file') === '1' || step ? new File(['a'.repeat(6 * 1024)], 'connections.csv') : null
  const initialFound = step && step !== 'reading'
    ? found(way === 'paste' ? { kind: 'text', text: '' } : { file: file ?? new File(['a'.repeat(6 * 1024)], 'connections.csv'), kind: 'file', source: 'file' })
    : undefined
  const listChoice: ListChoice = params.get('list') === 'new' ? { kind: 'new', name: 'Workshop guests' }
    : params.get('list') === 'taken' ? { kind: 'new', name: 'Spring newsletter' }
    : params.get('list') === 'existing' ? { kind: 'existing', id: 'l1' } : openedList
      ? { kind: 'existing', id: openedList } : { kind: 'none' }
  const total = initialFound ? initialFound.people.filter((person) => !person.existing).length : 0
  const outcome: AddOutcome | undefined = step === 'done' ? {
    list: listChoice.kind === 'existing' ? lists.find((row) => row.id === listChoice.id) ?? null
      : listChoice.kind === 'new' ? { count: total, id: 'l4', name: listChoice.name } : null,
    progress: { added: total - (fail === 'some' ? 3 : 0), failed: fail === 'some' ? 3 : 0, total },
  } : undefined

  const dialogProps: Omit<AddContactsDialogProps, 'open' | 'onClose'> = {
    connections,
    initial: {
      ...(fail === 'read' ? { error: 'add.errors.file' } : {}),
      ...(file ? { file } : {}),
      ...(initialFound ? { found: initialFound } : {}),
      list: listChoice,
      ...(outcome ? { outcome } : {}),
      ...(step === 'adding' ? { progress: { added: Math.floor(total / 4), failed: 0, total } } : {}),
      source: (['file', 'linkedin', 'mailchimp', 'hubspot'] as const).find((value) => value === params.get('source')) ?? 'file',
      ...(step ? { step } : {}),
      way,
    },
    lists,
    onAdd: async (people, choice, report) => {
      const count = people.length
      let added = 0
      while (added < count) {
        await wait(40)
        added = Math.min(count, added + Math.max(1, Math.ceil(count / 40)))
        if (fail === 'add' && added > count / 3) throw new Error('add failed')
        report({ added, failed: 0, total: count })
      }
      const failed = fail === 'some' ? Math.min(3, count) : 0
      const list = choice.kind === 'new'
        ? { count: count - failed, id: `l${lists.length + 1}`, name: choice.name }
        : choice.kind === 'existing' ? lists.find((row) => row.id === choice.id) ?? null : null
      if (choice.kind === 'new' && list) setLists((previous) => [...previous, list])
      return { list, progress: { added: count - failed, failed, total: count } }
    },
    onChangeColumns: () => undefined,
    onConnectMailchimp: async () => {
      await wait(700)
      setConnections((previous) => ({ ...previous, mailchimp: {
        account: 'hello@acme.cz',
        choices: [{ count: 1840, id: 'a1', name: 'Newsletter' }, { count: 96, id: 'a2', name: 'Workshop alumni' }],
      } }))
    },
    onOpenList: (id) => { setAdding(false); setOpenedList(id) },
    onRead: async (request) => {
      await wait(900)
      if (fail === 'read') throw new Error('read failed')
      return found(request)
    },
    onSeeFailed: () => undefined,
    renderForm: (listChooser: ReactNode, form) => (
      <CrmRecordForm beforeActions={listChooser} formId={form.id} onPendingChange={form.onPendingChange}
        schema={SCHEMA} />
    ),
  }

  const list = openedList ? lists.find((row) => row.id === openedList) ?? null : null
  const rows = contactRows(list ? list.count : 12)
  const menu = buildClientsMenuModel({
    accounts: [], contactCounts: { all: 312, suggestions: 0 }, counts: undefined, lists,
    onConnectMailbox: () => undefined, onCreateContact: () => setAdding(true),
    onCreateList: () => setCreatingList(true),
    onDeleteList: () => undefined, onRenameList: () => undefined,
    pathname: '/comms/customers', search: list ? `?view=all&list=${list.id}` : '?view=all', t: { comms },
    teamOpenCounts: {}, teams: [],
  })
  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row">
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <SidebarMenu expansion={controller} model={menu} />
      </div>
      <main className="flex min-h-screen min-w-0 flex-1 flex-col">
        {/* An empty list has one thing to do, and the empty state says it; a second button would say it twice. */}
        <ScreenHeader
          actions={rows.length > 0
            ? [{ id: 'add', label: t('add.title'), onSelect: () => setAdding(true), primary: true, priority: 100 }] : []}
          onBack={list ? () => setOpenedList(null) : undefined}
          title={list ? list.name : t('contacts.title')}
        />
        <PageBody className="gap-4">
          {/* A list with nobody in it has nothing to search; the one thing to do is on the empty state. */}
          {rows.length > 0 ? (
            <ListToolbar search={{ label: t('contacts.search'), onChange: () => undefined, value: '' }} />
          ) : null}
          <ContactsTable
            empty={(
              <EmptyState action={(
                <button className="admin-button admin-button-primary admin-button-compact" onClick={() => setAdding(true)}
                  type="button">{list ? t('lists.addTo', { list: list.name }) : t('lists.addContacts')}</button>
              )}>{t('lists.empty')}</EmptyState>
            )}
            loading={false}
            rows={rows}
            teams={[]}
          />
        </PageBody>
        <AddContactsDialog {...dialogProps} onClose={() => setAdding(false)} open={adding} />
        <NewListDialog
          existingNames={lists.map((row) => row.name)}
          onClose={() => setCreatingList(false)}
          onCreate={async (name) => {
            await wait(400)
            const id = `l${lists.length + 1}`
            setLists((previous) => [...previous, { count: 0, id, name }])
            setOpenedList(id)
            return id
          }}
          open={creatingList}
        />
      </main>
    </div>
  )
}

const client = createApiClient({ baseUrl: '', token: 'add-contacts-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Add contacts fixture root is missing.')
document.documentElement.dataset.theme = new URLSearchParams(window.location.search).get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <BrowserRouter><Fixture /></BrowserRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
