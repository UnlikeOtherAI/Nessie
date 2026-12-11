import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import copy from '../src/i18n/locales/en-GB/triggers.json'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'

test('weekly permission shows its scope, waits for submission and explains a stale proposal', async () => {
  const dom = new JSDOM('<main id="app"></main>', { url: 'https://fixture.test' })
  const globals = { window: dom.window, document: dom.window.document, React, IS_REACT_ACT_ENVIRONMENT: true }
  const saved = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { OwnedWeeklyTaskPermissions, WeeklyProjectionPermission } = await import('../src/components/features/triggers/WeeklyProjectionPermission.js')
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const button = () => host.querySelector<HTMLButtonElement>('[role="switch"]')
  const url = '/api/triggers/rule/weekly-projection'
  let view = { eligible: true, authorized: false, canWithdraw: false, expectedScope: 'review-1',
    channel: 'Planning', cadence: { cron: '0 9 * * 3', timezone: 'Europe/London' } }
  const submitted: unknown[] = []
  let finish: (() => void) | undefined
  const api = {
    get: async (path: string) => {
      if (path === '/api/agents/reporter/weekly-projections') return [{ id: 'rule', taskName: 'Weekly review', ...view }]
      assert.equal(path, url)
      return { ...view }
    },
    post: async (path: string, value: { authorize: boolean; expectedScope: string }) => {
      assert.equal(path, url)
      submitted.push(value)
      await new Promise<void>(resolve => { finish = resolve })
      if (value.expectedScope !== view.expectedScope) throw new Error('PROJECTION_SCOPE_CHANGED')
      view = { ...view, authorized: value.authorize, canWithdraw: value.authorize, expectedScope: 'review-2' }
      return { authorized: value.authorize }
    },
  } as unknown as import('@nessie/client-core').ApiClient
  const settle = () => React.act(async () => { await delay(30) })
  const mount = (key: string, memberTab = true) => React.act(async () => {
    root.render(<QueryClientProvider client={cache}><ApiClientProvider client={api}>
      {memberTab ? <OwnedWeeklyTaskPermissions key={key} agentId="reporter" empty={null} />
        : <WeeklyProjectionPermission key={key} triggerId="rule" />}
    </ApiClientProvider></QueryClientProvider>)
  })
  const submit = () => React.act(async () => { button()!.click(); await delay(30) })
  const release = () => React.act(async () => { assert.ok(finish); finish(); finish = undefined; await delay(30) })
  try {
    activateTeamContent({ apiOrigin: 'https://fixture.test', organizationId: 'org', teamId: 'team', userId: 'owner' })
    await mount('first')
    await settle()
    assert.equal(button()?.getAttribute('aria-checked'), 'false')
    for (const scope of ['Weekly review', 'Wednesday', '09:00', 'Europe/London', '168 hours', 'protected channel Planning']) {
      assert.ok(host.textContent?.includes(scope), scope)
    }
    await submit()
    assert.deepEqual(submitted[0], { authorize: true, expectedScope: 'review-1' })
    assert.equal(button()?.disabled, true)
    await release()
    await mount('reopened')
    await settle()
    assert.equal(button()?.getAttribute('aria-checked'), 'true')
    await submit()
    assert.deepEqual(submitted[1], { authorize: false, expectedScope: 'review-2' })
    await release()
    await mount('withdrawn')
    await settle()
    assert.equal(button()?.getAttribute('aria-checked'), 'false')
    await mount('detail', false)
    await settle()
    view = { ...view, expectedScope: 'changed', eligible: false }
    await submit()
    await release()
    await settle()
    assert.equal(button(), null)
    assert.equal(host.querySelector('[role="alert"]')?.textContent, copy.weeklyProjection.error)
    await React.act(async () => { retireTeamContent() })
    assert.equal(host.textContent, '')
    assert.equal(submitted.length, 3)
  } finally {
    await React.act(async () => { root.unmount() })
    cache.clear()
    retireTeamContent()
    dom.window.close()
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
