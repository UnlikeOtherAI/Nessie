import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { installTestGlobals } from './support/install-test-globals.js'
import { initializeTestLocalization } from './support/localization-assertions.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { projectKeys } from '../src/facades/projects/keys'
import { teamCalendarKeys } from '../src/facades/team-calendar/keys'

test('new calendar keeps its name through a failed project read and requires a real owner after refresh', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost:5455/calendar?tab=setup&part=calendars' })
  const { window } = dom
  const { document } = window
  const restore = installTestGlobals({ window, document, IS_REACT_ACT_ENVIRONMENT: true,
    navigator: window.navigator, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
    Element: window.Element, getComputedStyle: window.getComputedStyle.bind(window) })
  const { createRoot } = await import('react-dom/client')
  const { CalendarsSection } = await import('../src/components/features/team-calendar/CalendarsSection')
  await initializeTestLocalization()
  activateTeamContent({ apiOrigin: window.location.origin, userId: 'reader', organizationId: 'org', teamId: 'team' })
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(document.getElementById('root')!)
  let attempts = 0
  let accountReads = 0
  const writes: unknown[] = []
  const project = { id: 'chosen', name: 'Workshop', archivedAt: null, viewerCanWrite: true }
  const client = {
    get: async (path: string) => {
      if (path === '/api/v1/comms/calendars') {
        if (++accountReads === 1) throw new Error('Accounts unavailable')
        return { accounts: [{ id: 'provider', state: 'needs_permission' }], calendars: [] }
      }
      assert.equal(path, '/api/v1/tasks/projects')
      if (++attempts === 1) throw new Error('Temporary refusal')
      return [project, { ...project, id: 'readonly', viewerCanWrite: false },
        { ...project, id: 'archive', archivedAt: '2026-11-01' }]
    },
    post: async (path: string, body: unknown) => { writes.push({ path, body }); return { id: 'created' } },
  } as unknown as ApiClient
  const waitFor = async (predicate: () => boolean) => {
    for (let i = 0; i < 50 && !predicate(); i++) await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0))
    })
    assert.ok(predicate())
  }
  try {
    await act(async () => root.render(h(QueryClientProvider, { client: queries },
      h(ApiClientProvider, { client }, h(CalendarsSection, { calendars: [], teamId: 'team',
        calendarName: () => '', onAddEvent: () => {} })))))
    const retry = () => Array.from(document.querySelectorAll('button')).find(item => item.textContent === 'Try again')
    const retryAccounts = () => Array.from(document.querySelectorAll('button'))
      .find(item => item.textContent === 'Retry accounts')
    const keepOwn = () => document.body.textContent?.includes('Keep your calendar in Nessie') === true
    await waitFor(() => Boolean(retry() && retryAccounts()))
    assert.equal(keepOwn(), false)
    const name = document.querySelector('input')!
    const picker = document.querySelector('select')!
    const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
      set.call(name, 'Launch dates')
      name.dispatchEvent(new window.Event('input', { bubbles: true }))
      retry()!.click()
    })
    await waitFor(() => picker.options.length > 1)
    assert.equal(attempts, 2)
    assert.deepEqual(Array.from(picker.options, option => option.value), ['', project.id])
    const choose = async (id: string) => act(async () => {
      picker.value = id
      picker.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    await choose(project.id)
    assert.equal(submit.disabled, false)
    await act(async () => retryAccounts()!.click())
    await waitFor(() => accountReads === 2 && !retryAccounts())
    assert.equal(keepOwn(), false)
    assert.equal(picker.value, project.id)
    await act(async () => {
      queries.setQueryData(teamCalendarKeys.directory('team'), { accounts: [], calendars: [] })
    })
    await waitFor(keepOwn)
    await act(async () => { queries.setQueryData(projectKeys.all, [{ ...project, viewerCanWrite: false }]) })
    await waitFor(() => submit.disabled)
    assert.equal(picker.getAttribute('aria-invalid'), 'true')
    assert.notEqual(picker.selectedOptions[0]?.textContent, 'The whole team')
    await act(async () => { picker.form!.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })) })
    assert.deepEqual(writes, [])
    assert.equal(name.value, 'Launch dates')
    await choose('')
    await act(async () => submit.click())
    await waitFor(() => writes.length === 1)
    assert.deepEqual(writes, [{ path: '/api/v1/comms/calendars', body: { kind: 'team', name: 'Launch dates' } }])
  } finally {
    await act(async () => root.unmount())
    queries.clear()
    retireTeamContent()
    dom.window.close()
    restore()
  }
})
