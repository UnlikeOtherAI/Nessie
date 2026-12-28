import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { CrmCatalog } from '@nessie/schemas'
import { makeMe } from '../e2e/live-entitlements/data'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { CrmReferenceInput } from '../src/components/features/comms/crm-records/CrmReferenceInput'
import { CrmRecordPicker, type CrmRecordSelection } from '../src/components/features/comms/crm-records/CrmRecordPicker'
import type { CrmScope } from '../src/facades/comms-crm/records'
import { CrmRecordPickerControl } from '../src/components/features/comms/crm-records/CrmRecordPickerControl'

const me = makeMe('member')
const scope: CrmScope = { kind: 'objects', provider: 'deepcrm', teamId: me.context.teamId }
const company = { id: 'native-company', key: 'company', label: 'Businesses', nameField: 'name' }
const person = { id: 'native-person', key: 'person', label: 'People', nameField: 'name' }
const catalog: CrmCatalog = { ...scope, authorityId: 'authority', authorityVersion: '1', schemaVersion: 'schema-1',
  canConfigure: false, objects: [company, person], relations: [], mapping: null,
  capabilities: { records: { state: 'ready' }, objectDefinition: { state: 'unsupported' },
    associationMetadata: { state: 'unsupported' }, associationWrite: { state: 'unsupported' } } }
const record = (id: string, objectId = company.id, overrides = {}) => ({
  id, objectId, displayName: 'Harbour Studio', provider: scope.provider, teamId: scope.teamId,
  authorityId: 'authority', authorityVersion: '1', version: 'record-1',
  values: { name: 'Harbour Studio' }, redactedKeys: ['billing_email'], ...overrides,
})
const directory = (records = [record('first'), record('second')], nextCursor: string | null = null) => ({
  records, scopes: [{ teamId: scope.teamId, status: 'ready', nextCursor }], nextCursor,
})
type Directory = ReturnType<typeof directory>

const mount = async (read: (url: URL) => Directory | Promise<Directory> = () => directory()) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/comms/businesses' })
  // React's pre-DOM import can select its legacy input event bridge in this shared test process.
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const requests: URL[] = []
  let currentCatalog = catalog
  let catalogFailure = false
  const api = {
    get: async () => {
      if (catalogFailure) throw new Error('Catalog unavailable')
      return currentCatalog
    },
    getPage: async (target: string) => {
      const url = new URL(target, dom.window.location.origin)
      requests.push(url)
      return { data: await read(url) }
    },
    post: async () => { throw new Error('Picker must not create records') },
  } as unknown as ApiClient
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity },
  } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (content: ReactNode, session = me) => {
    await act(async () => root.render(h(QueryClientProvider, { client },
      h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
        h(ApiClientProvider, { client: api }, h(MemoryRouter, null, content))))))
  }
  const flush = async () => { await act(async () => { await new Promise((done) => setTimeout(done, 0)) }) }
  const waitFor = async (check: () => boolean) => {
    for (let n = 0; n < 50 && !check(); n += 1) await flush()
    assert.ok(check(), 'Expected picker state did not arrive')
  }
  const buttons = (name: string) => [...dom.window.document.querySelectorAll('button')]
    .filter((button) => button.textContent?.trim() === name || button.getAttribute('aria-label') === name)
  const click = async (name: string, index = 0) => {
    const button = buttons(name)[index]
    assert.ok(button, 'Missing button: ' + name)
    await act(async () => button.click())
  }
  const chooseObject = async (value: string) => {
    const select = dom.window.document.querySelector<HTMLSelectElement>('select[aria-label="Record type"]')
    assert.ok(select)
    await act(async () => {
      select.value = value
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
  }
  const search = async (value: string) => {
    const input = dom.window.document.querySelector<HTMLInputElement>('input[type="search"]')
    assert.ok(input)
    await act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }))
    })
  }
  const picker = (onSelect: (selection: CrmRecordSelection) => void, extra = {}) =>
    h(CrmRecordPicker, { scope, targets: [company.id], pickerId: 'test', open: true, onSelect, ...extra })
  return { dom, requests, render, waitFor, flush, click, buttons, chooseObject, search, picker, client,
    setCatalog: (next: CrmCatalog) => { currentCatalog = next },
    failCatalog: (failed: boolean) => { catalogFailure = failed },
    close: async () => {
      await act(async () => root.unmount())
      client.clear()
      dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('multiple native objects need an explicit choice; homonyms return the exact permitted object, record and scope', async () => {
  const ui = await mount()
  const selected: CrmRecordSelection[] = []
  try {
    await ui.render(ui.picker((next) => selected.push(next), { targets: [company.id, person.id] }))
    await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('select')))
    assert.equal(ui.requests.length, 0)
    assert.deepEqual(selected, [])
    await ui.chooseObject(company.id)
    await ui.waitFor(() => ui.buttons('Harbour Studio').length === 2)
    assert.deepEqual(selected, [])
    await ui.click('Harbour Studio', 1)
    assert.deepEqual(selected, [{ object: company, record: record('second'), scope: {
      ...scope, objectId: company.id, authorityId: 'authority', authorityVersion: '1',
    } }])
    assert.equal(ui.requests[0]!.searchParams.get('objectId'), company.id)
    assert.equal(ui.requests[0]!.searchParams.get('teamId'), scope.teamId)
    assert.equal(ui.dom.window.document.body.textContent?.includes('billing_email'), false)
    assert.equal('billing_email' in selected[0]!.record.values, false)
    assert.equal(ui.buttons('Create record').length, 0)
  } finally { await ui.close() }
})

test('paging uses the shared cursor trail and a new search starts without the old cursor', async () => {
  const ui = await mount((url) => directory([record(url.searchParams.get('cursor') ? 'page-two' : 'page-one')], 'cursor-2'))
  const selected: CrmRecordSelection[] = []
  try {
    await ui.render(ui.picker((next) => selected.push(next)))
    await ui.waitFor(() => ui.buttons('Next page').length === 1)
    await ui.click('Next page')
    await ui.waitFor(() => ui.requests.some((url) => url.searchParams.get('cursor') === 'cursor-2'))
    await ui.waitFor(() => ui.client.isFetching() === 0 && ui.buttons('Harbour Studio').length === 1)
    await ui.click('Harbour Studio')
    assert.equal(selected[0]?.record.id, 'page-two')
    await ui.search('Harbour')
    await ui.waitFor(() => ui.requests.some((url) => url.searchParams.get('query') === 'Harbour'))
    assert.equal(ui.requests.at(-1)!.searchParams.get('cursor'), null)
    assert.ok(ui.requests.every((url) => Number(url.searchParams.get('limit')) <= 100))
  } finally { await ui.close() }
})

test('foreign team, provider, authority and object rows cannot be displayed or selected', async () => {
  const invalid = [
    record('foreign-team', company.id, { teamId: 'another-team', displayName: 'Hidden team' }),
    record('foreign-provider', company.id, { provider: 'hubspot', displayName: 'Hidden provider' }),
    record('foreign-authority', company.id, { authorityId: 'retired-authority', displayName: 'Hidden authority' }),
    record('foreign-object', person.id, { displayName: 'Hidden object' }),
  ]
  const ui = await mount(() => directory([...invalid, record('permitted')], 'foreign-cursor'))
  try {
    await ui.render(ui.picker(() => undefined))
    await ui.waitFor(() => ui.buttons('Harbour Studio').length === 1)
    assert.equal(ui.dom.window.document.body.textContent?.includes('Hidden'), false)
    assert.equal(ui.buttons('Next page').length, 0, 'Mismatched page metadata must not expose a cursor or count')
    await ui.render(ui.picker(() => assert.fail('Disabled selection'), { disabled: true }))
    await ui.click('Harbour Studio')
  } finally { await ui.close() }
})

test('closed pickers do not fetch records; catalog failure offers Retry without an empty success', async () => {
  const ui = await mount(() => directory([]))
  try {
    await ui.render(ui.picker(() => undefined, { open: false }))
    await ui.flush()
    assert.equal(ui.requests.length, 0)
    ui.failCatalog(true)
    await act(async () => { await ui.client.invalidateQueries() })
    await ui.render(ui.picker(() => undefined))
    await ui.waitFor(() => ui.buttons('Retry').length === 1)
    assert.equal(ui.dom.window.document.body.textContent?.includes('No records found.'), false)
    ui.failCatalog(false)
    await ui.click('Retry')
    await ui.waitFor(() => ui.dom.window.document.body.textContent?.includes('No records found.') === true)
  } finally { await ui.close() }
})

test('both pickers retry missing or failed scopes in place without offering a stale record or a cursor', async () => {
  for (const reference of [false, true]) {
    let attempts = 0
    const ui = await mount(url => {
      if (!url.searchParams.has('query')) return directory([])
      attempts += 1
      if (attempts === 1) return { ...directory([]), scopes: [] }
      if (attempts === 2) return { ...directory([record('stale')], 'stale-cursor'),
        scopes: [{ teamId: scope.teamId, status: 'CRM_UNAVAILABLE', nextCursor: null }] }
      return directory([record('fresh')])
    })
    const fail = () => assert.fail('Retry is not a selection')
    try {
      await ui.render(reference ? h(CrmReferenceInput, {
        scope, targets: [company.id], pickerId: 'field', open: true, onOpen: fail, value: null, onChange: fail,
      }) : ui.picker(fail))
      await ui.waitFor(() => ui.dom.window.document.body.textContent?.includes('No records found.') === true)
      await ui.search('Harbour')
      for (const attempt of [1, 2]) {
        await ui.waitFor(() => attempts === attempt && ui.buttons('Retry').length === 1 && !ui.client.isFetching())
        assert.ok(ui.dom.window.document.body.textContent?.includes('Could not search the CRM.'))
        assert.equal(ui.dom.window.document.body.textContent?.includes('No records found.'), false)
        assert.equal(ui.buttons('Harbour Studio').length, 0)
        assert.equal(ui.buttons('Next page').length, 0)
        await ui.click('Retry')
      }
      await ui.waitFor(() => ui.buttons('Harbour Studio').length === 1)
      assert.equal(ui.buttons('Retry').length, 0)
      assert.deepEqual(ui.requests.slice(-3).map(url => url.searchParams.get('query')), Array(3).fill('Harbour'))
    } finally { await ui.close() }
  }
})

test('legacy hosts keep link, clear, toggle and reference payload; toggle=false leaves closing to the host', async () => {
  const ui = await mount()
  const changes: unknown[] = []
  const opened: (string | null)[] = []
  const props = { scope, targets: [company.id], pickerId: 'field', open: true,
    value: { objectId: company.id, recordId: 'old', displayName: 'Old client' },
    onChange: (value: unknown) => changes.push(value), onOpen: (id: string | null) => opened.push(id) }
  try {
    await ui.render(h(CrmReferenceInput, props))
    await ui.waitFor(() => ui.buttons('Harbour Studio').length === 2)
    assert.equal(ui.dom.window.document.querySelector('a')?.getAttribute('href'),
      '/comms/records/deepcrm/' + scope.teamId + '/' + company.id + '/old')
    await ui.click('Clear selection')
    await ui.click('Close picker')
    await ui.click('Harbour Studio', 1)
    assert.deepEqual(changes, [null, { objectId: company.id, recordId: 'second', displayName: 'Harbour Studio' }])
    assert.deepEqual(opened, [null, null])
    await ui.render(h(CrmReferenceInput, { ...props, toggle: false }))
    assert.equal(ui.dom.window.document.querySelector('a'), null)
    assert.equal(ui.buttons('Clear selection').length, 0)
    assert.equal(ui.buttons('Close picker').length, 0)
    await ui.click('Harbour Studio')
    assert.equal(opened.at(-1), null)
  } finally { await ui.close() }
})

test('authority replacement retires cached rows and resets explicit object choice', async () => {
  const ui = await mount()
  const selected: CrmRecordSelection[] = []
  const content = () => ui.picker((next) => selected.push(next), { targets: [company.id, person.id] })
  try {
    await ui.render(content())
    await ui.waitFor(() => Boolean(ui.dom.window.document.querySelector('select')))
    await ui.chooseObject(company.id)
    await ui.waitFor(() => ui.buttons('Harbour Studio').length === 2)
    ui.setCatalog({ ...catalog, authorityId: 'replacement-authority' })
    await act(async () => { await ui.client.invalidateQueries({ queryKey: ['comms-crm', 'catalog'] }) })
    await ui.waitFor(() => ui.dom.window.document.querySelector<HTMLSelectElement>('select')?.value === '')
    assert.equal(ui.buttons('Harbour Studio').length, 0)
    await ui.chooseObject(company.id)
    await ui.flush()
    assert.equal(ui.buttons('Harbour Studio').length, 0, 'Old authority rows remained selectable from the directory cache')
    assert.deepEqual(selected, [])
  } finally { await ui.close() }
})

test('a late old-team read cannot populate a new team picker', async () => {
  let finishOld: (result: Directory) => void = () => assert.fail('Old request not started')
  const delayed = new Promise<Directory>((done) => { finishOld = done })
  const otherTeam = '20000000-0000-4000-8000-000000000002'
  const ui = await mount((url) => url.searchParams.get('teamId') === scope.teamId
    ? delayed : directory([record('new-team-record', company.id, { teamId: otherTeam, displayName: 'New team client' })]))
  try {
    await ui.render(ui.picker(() => assert.fail('Unexpected automatic choice')))
    await ui.waitFor(() => ui.requests.length === 1)
    ui.setCatalog({ ...catalog, teamId: otherTeam })
    await ui.render(ui.picker(() => undefined, { scope: { ...scope, teamId: otherTeam } }))
    await ui.waitFor(() => ui.buttons('New team client').length === 1)
    await act(async () => finishOld(directory()))
    await ui.flush()
    assert.equal(ui.buttons('Harbour Studio').length, 0)
    assert.equal(ui.buttons('New team client').length, 1)
  } finally { await ui.close() }
})


test('primary-redacted labels and values never reach the shared picker DOM or selection callback', async () => {
  const ui = await mount(() => directory([record('permitted-native-id', company.id, {
    displayName: 'Hidden primary name', values: { name: 'Hidden primary name' }, redactedKeys: ['name'],
  })]))
  const selected: CrmRecordSelection[] = []
  try {
    await ui.render(ui.picker(next => selected.push(next)))
    await ui.waitFor(() => ui.buttons('permitted-native-id').length === 1)
    assert.equal(ui.dom.window.document.body.textContent?.includes('Hidden primary name'), false)
    await ui.click('permitted-native-id')
    assert.equal(selected[0]?.record.displayName, 'permitted-native-id')
    assert.deepEqual(selected[0]?.record.values, {})
    assert.equal(JSON.stringify(selected).includes('Hidden primary name'), false)
  } finally { await ui.close() }
})

test('same-authority revision changes cannot reuse or select cached directory rows', async () => {
  let complete!: (page: Directory) => void
  const next = new Promise<Directory>(resolve => { complete = resolve })
  let reads = 0
  const ui = await mount(() => ++reads === 1 ? directory() : next)
  const selected: CrmRecordSelection[] = []
  try {
    await ui.render(ui.picker(value => selected.push(value)))
    await ui.waitFor(() => ui.buttons('Harbour Studio').length === 2)
    ui.setCatalog({ ...catalog, authorityVersion: '2', schemaVersion: 'schema-2' })
    await act(async () => { await ui.client.invalidateQueries({ queryKey: ['comms-crm', 'catalog'] }) })
    await ui.waitFor(() => ui.requests.length === 2)
    assert.equal(ui.buttons('Harbour Studio').length, 0, 'old cache cannot paint under catalog revision two')
    await act(async () => complete(directory([record('current', company.id,
      { authorityVersion: '2', displayName: 'Current client' })])))
    await ui.waitFor(() => ui.buttons('Current client').length === 1)
    await ui.click('Current client')
    assert.equal(selected[0]?.scope.authorityVersion, '2')
    await ui.render(ui.picker(() => assert.fail('Stale explicit scope'),
      { scope: { ...scope, authorityId: 'authority', authorityVersion: '1' } }))
    await ui.flush()
    assert.equal(ui.buttons('Current client').length, 0)
  } finally { await ui.close() }
})


test('Finance labels remain visible with values and disclosure is reserved for navigable rows', async () => {
  const ui = await mount()
  const selected: string[] = []
  const control = { objectId: 'person', objects: [{ id: 'person', label: 'People' }],
    objectLabel: 'Record type', searchLabel: 'Search clients', search: 'Casey',
    onObjectChange: () => undefined, onSearchChange: () => undefined,
    rows: [{ id: 'exact-person', title: 'Casey', description: 'CRM record ID: exact-person',
      onSelect: () => selected.push('exact-person') }] }
  try {
    await ui.render(h(CrmRecordPickerControl, { ...control, navigable: true }))
    const labels = [...ui.dom.window.document.querySelectorAll('label')]
    assert.deepEqual(labels.map(label => label.textContent), ['Record type', 'Search clients'])
    for (const label of labels) assert.ok(ui.dom.window.document.getElementById(label.htmlFor))
    assert.equal(ui.dom.window.document.querySelector<HTMLInputElement>('input')?.value, 'Casey')
    assert.equal(ui.dom.window.document.querySelectorAll('[data-icon="chevronRight"]').length, 1)
    await ui.click('CaseyCRM record ID: exact-person')
    assert.deepEqual(selected, ['exact-person'])
    await ui.render(h(CrmRecordPickerControl, control))
    assert.equal(ui.dom.window.document.querySelectorAll('[data-icon="chevronRight"]').length, 0)
    assert.equal(ui.requests.length, 0, 'Presentation options must not add source reads')
  } finally { await ui.close() }
})
