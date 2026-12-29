import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { FinanceLiveClients } from '../src/components/features/finance/live/FinanceLiveClients'
import { ClientFinanceContext } from '../src/components/features/finance/live/ClientFinanceContext'
import { FinanceDraftClientFilter } from '../src/components/features/finance/drafts/FinanceDraftClientFilter'
import { FinanceDraftClientPicker } from '../src/components/features/finance/drafts/FinanceDraftClientPicker'
import { parseUserId, type FinanceClientRoleCapability, type FinanceClientFailureState } from '@nessie/schemas'
import { makeMe } from '../e2e/live-entitlements/data'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

const me = makeMe('member')
me.user.superAdmin = true
const binding = { organizationId: me.context.organizationId, teamId: me.context.teamId, provider: 'deepcrm' as const,
  authorityBindingId: '11111111-1111-4111-8111-111111111111', authorityId: '22222222-2222-4222-8222-222222222222',
  namespaceId: '33333333-3333-4333-8333-333333333333' }
const reference = { organizationId: binding.organizationId, teamId: binding.teamId, provider: binding.provider,
  authorityBindingId: binding.authorityBindingId, nativeObjectId: 'native-person', nativeRecordId: 'person-2' }
const provenance = { source: 'deepcrm', authorityVersion: '1', catalogSchemaVersion: '1',
  observedAt: '2026-11-08T00:00:00Z', visibility: 'current_viewer', financialRecords: 'unavailable' }
const roles = ['business', 'person'].map(role => ({ role, state: 'ready', nativeObjectId: 'native-' + role,
  objectType: role, label: role, schemaVersion: '1' }))
const resolution = { binding, provenance, client: { reference, role: 'person', displayName: 'Permitted exact person',
  schemaVersion: '1', recordVersion: '1', redactedKeys: ['private_email'],
  contactFields: [{ key: 'email', label: 'Email', type: 'email', value: 'permitted@example.invalid' }] } }

const Location = () => { const location = useLocation(); return h('output', { 'data-location': true }, location.pathname + location.search) }
const mount = async (options: { picker?: boolean; crm?: boolean; filter?: boolean;
  party?: 'billTo' | 'payer' | 'deliveryContact' } = {}) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost:5455/finance/live/clients', pretendToBeVisual: true })
  // React imported before a DOM uses the legacy input bridge in this Node fixture.
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  let visible = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visible })
  const timers = new Map<number, () => void>()
  let timerSequence = 0
  dom.window.setInterval = ((callback: () => void) => {
    const id = ++timerSequence; timers.set(id, callback); return id
  }) as typeof dom.window.setInterval
  dom.window.clearInterval = id => { timers.delete(id) }
  let currentBinding = binding
  let failed = false
  const finishes: Array<() => void> = []
  let hold = false
  let holdCapabilities = false
  let currentRoles = roles as FinanceClientRoleCapability[]
  let capabilityFailure: FinanceClientFailureState | null = null
  let canConfigure = false
  let settingsTeam = binding.teamId
  const calls: string[] = []
  const api = { get: async (path: string) => {
    calls.push(path)
    if (path === '/api/v1/finance/entities') return { organizationId: binding.organizationId,
      teamId: binding.teamId, entities: [], defaultEntityId: null }
    if (path === '/api/v1/finance/native/context') throw new ApiClientError('Native not configured', 'UNAVAILABLE', 503)
    if (path.startsWith('/api/v1/finance/clients/create-admission?'))
      throw new ApiClientError('Not admitted', 'FINANCE_CLIENT_UNSUPPORTED', 409, { state: 'unsupported' })
    if (path === '/api/v1/comms/crm-authorities') return { catalogEntryId: 'deepcrm', authorities: [], teams: [{
      id: settingsTeam, name: 'Selected team', externalOrgId: null, externalTeamId: null, canConfigure }] }
    if (path === '/api/v1/finance/drafts/capabilities') return { contractVersion: 1,
      organizationId: me.context.organizationId, teamId: me.context.teamId,
      actions: { create: false, edit: false, revoke: false } }
    const capability = path.endsWith('/capabilities')
    const role = new URL(path, 'http://localhost').searchParams.get('role') ?? 'business'
    const result = structuredClone(capability ? capabilityFailure ? { state: capabilityFailure, code: 'FIXTURE_FAILURE' }
      : { state: 'ready', binding: currentBinding, roles: currentRoles, provenance }
      : path.includes('/resolve?') ? resolution : { binding: currentBinding, provenance,
          records: [{ ...resolution.client, role, displayName: 'Permitted exact ' + role,
            reference: { ...reference, nativeObjectId: 'native-' + role } }], nextCursor: null, coverage: 'exhausted' })
    const failedAtStart = failed
    if (capability ? holdCapabilities : hold) await new Promise<void>(done => { finishes.push(done) })
    if (!capability && failedAtStart)
      throw new ApiClientError('Denied', 'FINANCE_CLIENT_NOT_FOUND', 404, { state: 'not_found' })
    return result
  } } as unknown as ApiClient
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity },
    mutations: { gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = async (session = me) => act(async () => {
    activateTeamContent({ apiOrigin: 'http://localhost', userId: session.user.id,
      organizationId: session.context.organizationId, teamId: session.context.teamId })
    root.render(h(QueryClientProvider, { client },
      h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
        h(ApiClientProvider, { client: api }, h(MemoryRouter, null, h(Location),
          options.party ? h(FinanceDraftClientPicker, { slot: options.party, personOnly: options.party === 'deliveryContact',
            beforeCover: async () => undefined, onSelect: () => undefined, onClose: () => undefined })
            : options.filter ? h(FinanceDraftClientFilter, { reference })
            : options.picker ? h(FinanceLiveClients) : options.crm
            ? h(ClientFinanceContext, { crm: { provider: 'deepcrm', teamId: binding.teamId,
              authorityId: binding.authorityId, role: 'person', objectId: reference.nativeObjectId,
              recordId: reference.nativeRecordId } }) : h(ClientFinanceContext, { reference }))))))
  })
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (check: () => boolean) => {
    for (let n = 0; n < 60 && !check(); n++) await flush()
    assert.ok(check(), 'Expected Finance state did not arrive')
  }
  const text = () => dom.window.document.body.textContent ?? ''
  return { dom, client, calls, render, waitFor, flush, text,
    setFailure: (value: boolean) => { failed = value },
    setCapabilityFailure: (value: FinanceClientFailureState) => { capabilityFailure = value },
    setSettings: (allowed: boolean, team = binding.teamId) => { canConfigure = allowed; settingsTeam = team },
    replaceBinding: () => { currentBinding = { ...binding, authorityBindingId: binding.namespaceId } },
    hold: () => { hold = true },
    holdCapabilities: () => { holdCapabilities = true },
    setRoleFailure: (state: FinanceClientFailureState) => { currentRoles = currentRoles.map(role =>
      role.role === 'person' ? { role: 'person', state, code: 'FIXTURE_' + state } : role) },
    release: () => { hold = false; holdCapabilities = false; for (const done of finishes.splice(0)) done() },
    cycle: async () => act(async () => { for (const callback of [...timers.values()]) callback() }),
    visibility: async (value: string) => act(async () => {
      visible = value; dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'))
    }),
    close: async () => {
      await act(async () => root.unmount())
      retireTeamContent()
      client.clear(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('same shared context shows only permitted CRM context and truthful unavailable financial records', async () => {
  const ui = await mount()
  try {
    await ui.render()
    await ui.waitFor(() => ui.text().includes('Permitted exact person')
      && ui.text().includes('Finance records could not be read. Try again.'))
    assert.ok(ui.text().includes('Finance records could not be read. Try again.'))
    assert.ok(ui.text().includes('permitted@example.invalid'))
    assert.ok(ui.dom.window.document.querySelector('[data-client-finance-context][data-nessie-private]'))
    assert.equal(ui.text().includes('private_email'), false)
    assert.equal(ui.text().includes('Zero outstanding'), false)
    assert.ok(ui.calls.every(path => path.startsWith('/api/v1/finance/clients')
      || path === '/api/v1/finance/entities' || path === '/api/v1/finance/drafts/capabilities'
      || path === '/api/v1/finance/native/context'), JSON.stringify(ui.calls))
    assert.ok(ui.calls.find(path => path.includes('authorityBindingId=' + binding.authorityBindingId)))
  } finally { await ui.close() }
})

test('identity precedes one exact draft doorway and each host has only its reciprocal navigation', async () => {
  for (const crm of [false, true]) {
    const ui = await mount({ crm })
    try {
      await ui.render(); await ui.waitFor(() => ui.text().includes('Permitted exact person'))
      await ui.waitFor(() => ui.text().includes('View drafts'))
      const buttons = [...ui.dom.window.document.querySelectorAll<HTMLButtonElement>('button')]
      const drafts = buttons.filter(button => button.textContent === 'View drafts')
      assert.equal(drafts.length, 1)
      assert.equal(ui.calls.filter(path => path === '/api/v1/finance/drafts/capabilities').length, 1,
        'binding resolution does not remount the team draft permission read')
      if (crm) assert.equal(ui.calls.filter(path => path === '/api/v1/finance/native/context').length, 1,
        'the exact client summary survives the transition from loading to ready')
      assert.equal(buttons.some(button => button.textContent === 'All invoice drafts'), false)
      const identity = ui.dom.window.document.querySelector('h2')!
      assert.ok(identity.compareDocumentPosition(drafts[0]) & ui.dom.window.Node.DOCUMENT_POSITION_FOLLOWING)
      const reciprocal = buttons.find(button => button.textContent === (crm ? 'View in Finance' : 'View client in Clients'))!
      assert.ok(reciprocal)
      assert.equal(buttons.some(button => button.textContent === (crm ? 'View client in Clients' : 'View in Finance')), false)
      assert.equal(buttons.some(button => button.textContent === 'Client Finance'), false)
      await act(async () => drafts[0]!.click())
      const location = ui.dom.window.document.querySelector('[data-location]')!.textContent!
      const url = new URL(location, 'http://localhost')
      assert.equal(url.pathname, '/finance/live/drafts')
      assert.equal(url.searchParams.get('authorityBindingId'), reference.authorityBindingId)
      assert.equal(url.searchParams.get('nativeObjectId'), reference.nativeObjectId)
      assert.equal(url.searchParams.get('nativeRecordId'), reference.nativeRecordId)
    } finally { await ui.close() }
  }
})

test('CRM refusal retains independent Finance reachability with accurate exact or team scope', async () => {
  for (const crm of [false, true]) {
    const ui = await mount({ crm })
    try {
      ui.setCapabilityFailure('denied'); await ui.render()
      await ui.waitFor(() => ui.text().includes(crm ? 'All invoice drafts' : 'View drafts'))
      assert.equal(ui.text().includes('Permitted exact person'), false)
      const action = [...ui.dom.window.document.querySelectorAll<HTMLButtonElement>('button')]
        .find(button => button.textContent === (crm ? 'All invoice drafts' : 'View drafts'))!
      await act(async () => action.click())
      const location = ui.dom.window.document.querySelector('[data-location]')!.textContent!
      assert.equal(location.includes('nativeRecordId=person-2'), !crm)
    } finally { await ui.close() }
  }
})

test('source discovery repairs settings under current selected-team permission instead of looping to a chooser', async () => {
  for (const [allowed, foreign] of [[true, false], [false, false], [true, true]]) {
    const ui = await mount({ picker: true })
    try {
      ui.setCapabilityFailure('binding_changed')
      ui.setSettings(allowed, foreign ? binding.namespaceId : binding.teamId)
      await ui.render(); await ui.waitFor(() => ui.calls.includes('/api/v1/comms/crm-authorities'))
      await ui.flush(); await ui.flush()
      assert.match(ui.text(), /This team’s customer record source changed/)
      const buttons = [...ui.dom.window.document.querySelectorAll<HTMLButtonElement>('button')]
      assert.equal(buttons.some(button => button.textContent === 'Choose client'), false)
      const settings = buttons.find(button => button.textContent === 'Open Customer records settings')
      assert.equal(Boolean(settings), allowed && !foreign)
      if (settings) {
        await act(async () => settings.click())
        assert.equal(ui.dom.window.document.querySelector('[data-location]')!.textContent, '/comms/crm-settings')
      }
      assert.equal(ui.calls.some(path => path.includes('/resolve?')), false)
    } finally { await ui.close() }
  }
})

test('client-filter names use current permitted identity and disappear on denied renewal without hiding the filter', async () => {
  const ui = await mount({ filter: true })
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Drafts for Permitted exact person'))
    assert.match(ui.text(), /Bill-to names below are saved document content/)
    ui.setFailure(true); await ui.cycle()
    await ui.waitFor(() => ui.text().includes('Current client details are unavailable'))
    assert.equal(ui.text().includes('Permitted exact person'), false)
    assert.match(ui.text(), /Filtered to the client reference in this link/)
  } finally { await ui.close() }
})

test('copied retired binding refuses before an exact-record read', async () => {
  const ui = await mount()
  try {
    ui.replaceBinding(); await ui.render()
    await ui.waitFor(() => ui.text().includes('previous customer record source'))
    assert.equal(ui.calls.some(path => path.includes('/resolve')), false)
    assert.equal(ui.text().includes('Permitted exact person'), false)
  } finally { await ui.close() }
})

test('team retirement and a late old-principal response cannot repaint protected context', async () => {
  const ui = await mount()
  try {
    ui.hold(); await ui.render()
    await ui.waitFor(() => ui.calls.some(path => path.includes('/resolve')))
    await ui.render({ ...me, context: { ...me.context, teamId: null },
      user: { ...me.user, id: parseUserId(binding.namespaceId) } })
    ui.release(); await ui.flush()
    assert.equal(ui.text().includes('Permitted exact person'), false)
    assert.equal(ui.text().includes('permitted@example.invalid'), false)
  } finally { await ui.close() }
})

test('visible renewal failure and hidden-tab resume retire the previous protected label', async () => {
  const ui = await mount()
  try {
    await ui.render(); await ui.waitFor(() => ui.text().includes('Permitted exact person'))
    ui.setFailure(true); await ui.cycle()
    await ui.waitFor(() => ui.text().includes('unavailable or you do not have access'))
    assert.equal(ui.text().includes('Permitted exact person'), false)
    ui.setFailure(false); await ui.cycle()
    await ui.waitFor(() => ui.text().includes('Permitted exact person'))
    await ui.visibility('hidden')
    assert.equal(ui.text().includes('Permitted exact person'), false)
    ui.hold(); await ui.visibility('visible')
    assert.equal(ui.text().includes('Permitted exact person'), false)
    ui.release(); await ui.waitFor(() => ui.text().includes('Permitted exact person'))
  } finally { await ui.close() }
})

test('capability renewal retires rows while keeping focused picker controls and cursor mounted', async () => {
  const realNow = Date.now
  let now = realNow()
  Date.now = () => now
  const ui = await mount({ picker: true })
  try {
    ui.holdCapabilities(); await ui.render()
    const filterButton = ui.dom.window.document.querySelector<HTMLButtonElement>('button[data-page-header-action="finance-filters"]:not([tabindex="-1"])')!
    await act(async () => filterButton.click())
    const input = ui.dom.window.document.querySelector<HTMLInputElement>('input[type="search"]')!
    assert.equal(input.disabled, true, 'Initial search cannot race ahead of the first admitted source')
    ui.release(); await ui.waitFor(() => ui.text().includes('Permitted exact business'))
    assert.equal(input.disabled, false)
    const setter = Object.getOwnPropertyDescriptor(ui.dom.window.HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      input.focus(); setter.call(input, 'Harbour')
      input.dispatchEvent(new ui.dom.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new ui.dom.window.KeyboardEvent('keyup', { bubbles: true }))
    })
    await ui.waitFor(() => ui.calls.some(path => path.includes('query=Harbour')))
    input.focus(); input.setSelectionRange(3, 3)
    ui.holdCapabilities(); now += 25000; await ui.cycle(); await ui.flush()
    assert.equal(ui.text().includes('Permitted exact business'), false)
    assert.equal(ui.dom.window.document.querySelector('input[type="search"]'), input)
    assert.equal(input.disabled, false, 'Periodic renewal keeps structural controls usable')
    assert.equal(ui.dom.window.document.activeElement, input)
    assert.equal(input.value, 'Harbour'); assert.equal(input.selectionStart, 3)
    now += 6000; await ui.flush()
    assert.equal(ui.text().includes('Permitted exact business'), false)
    ui.release(); await ui.waitFor(() => ui.text().includes('Permitted exact business'))
    assert.equal(ui.dom.window.document.activeElement, input)
    assert.equal(input.selectionStart, 3)
  } finally { Date.now = realNow; await ui.close() }
})
test('reciprocal semantic roles retain denied, unsupported and unavailable states without resolving a record', async () => {
  for (const [state, copy] of [['denied', 'do not have access'], ['unsupported', 'not supported'],
    ['unavailable', 'could not be loaded'], ['unconfigured', 'not configured']] as const) {
    const ui = await mount({ crm: true })
    try {
      ui.setRoleFailure(state); await ui.render()
      await ui.waitFor(() => ui.text().includes(copy))
      assert.equal(ui.calls.some(path => path.includes('/resolve?')), false)
      assert.equal(ui.text().includes('Permitted exact person'), false)
    } finally { await ui.close() }
  }
})
test('an old successful response cannot repaint after a principal change within the same team', async () => {
  const ui = await mount()
  try {
    ui.hold(); await ui.render()
    await ui.waitFor(() => ui.calls.some(path => path.includes('/resolve?')))
    ui.setFailure(true)
    await ui.render({ ...me, user: { ...me.user, id: parseUserId(binding.namespaceId), superAdmin: true } })
    await ui.waitFor(() => ui.calls.filter(path => path.includes('/resolve?')).length === 2)
    ui.release()
    await ui.waitFor(() => ui.text().includes('unavailable or you do not have access'))
    assert.equal(ui.text().includes('Permitted exact person'), false)
    assert.equal(ui.text().includes('permitted@example.invalid'), false)
  } finally { await ui.close() }
})


test('each party chooser names its role and keeps labelled controls and exact record IDs without create admission', async () => {
  for (const [party, title] of [['billTo', 'Choose who to bill'], ['payer', 'Choose payer'],
    ['deliveryContact', 'Choose delivery contact']] as const) {
    const ui = await mount({ party })
    try {
      await ui.render(); await ui.waitFor(() => ui.text().includes('CRM record ID: person-2'))
      const dialog = ui.dom.window.document.querySelector('[role="dialog"]')!
      assert.ok(dialog)
      assert.match(dialog.textContent!, new RegExp(title))
      const labels = [...dialog.querySelectorAll('label')]
      assert.deepEqual(labels.map(label => label.textContent), ['Record type', 'Search clients'])
      for (const label of labels) assert.ok(ui.dom.window.document.getElementById(label.htmlFor))
      const roles = dialog.querySelector('select')!
      assert.deepEqual([...roles.options].map(option => option.value),
        party === 'deliveryContact' ? ['person'] : ['business', 'person'])
      if (party === 'deliveryContact') assert.equal(roles.value, 'person')
      assert.equal(dialog.querySelectorAll('[data-icon="chevronRight"]').length, 0)
      assert.equal(ui.text().includes('Create client'), false)
    } finally { await ui.close() }
  }
})

test('a missing delivery contact reopens the same draft picker without navigating', async () => {
  const ui = await mount({ party: 'deliveryContact' })
  const document = ui.dom.window.document
  const button = (text: string) => [...document.querySelectorAll('[role="dialog"] button')]
    .find(element => element.textContent?.includes(text)) as HTMLButtonElement | undefined
  try {
    await ui.render()
    await ui.waitFor(() => Boolean(button('Permitted exact person')))
    const before = document.querySelector('[data-location]')!.textContent
    ui.setFailure(true)
    await act(async () => button('Permitted exact person')!.click())
    await ui.waitFor(() => Boolean(button('Choose client')))
    ui.setFailure(false)
    await act(async () => button('Choose client')!.click())
    await ui.waitFor(() => Boolean(button('Permitted exact person')))
    assert.equal(document.querySelector('[data-location]')!.textContent, before)
    assert.equal(document.querySelector('select')!.value, 'person')
    assert.equal(ui.calls.filter(path => path.includes('/resolve?')).length, 1)
  } finally { await ui.close() }
})
