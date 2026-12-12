import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h, useRef } from 'react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { useT3CatalogSiteAgent } from '../src/facades/executors/useT3CatalogSiteAgent'
import { siteAgentCapabilities } from '../../packages/site-agent-browser/src/capability-registry'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { catalogTarget } from './support/t3-catalog-tool-fixture'

test('actual catalog hook retires route/source/team leases and refuses private, disabled or removed source containers', async t => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true, url: 'https://app.example' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement,
    Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const client = createApiClient({ baseUrl: 'https://api.example', token: 'fixture' })
  let navigate!: ReturnType<typeof useNavigate>
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ data: { state: 'denied' } }) })
  const Owner = ({ environmentId }: { environmentId: string }) => {
    const element = useRef<HTMLDivElement>(null)
    navigate = useNavigate()
    useT3CatalogSiteAgent(element, [{ ...catalogTarget, environmentId }])
    return h('div', { ref: element, 'data-test-directory': '' },
      h('section', { 'data-t3-executor': catalogTarget.executorId, 'data-t3-environment': environmentId }))
  }
  const render = async (environmentId = catalogTarget.environmentId) => {
    await act(async () => root.render(
      h(MemoryRouter, {}, h(ApiClientProvider, { client }, h(Owner, { environmentId }))),
    ))
    for (const element of dom.window.document.querySelectorAll('div,section')) {
      Object.defineProperty(element, 'getClientRects', { configurable: true, value: () => [{ width: 100, height: 40 }] })
    }
  }
  activateTeamContent({ apiOrigin: 'https://api.example', userId: 'synthetic', organizationId: 'org', teamId: 'team' })
  try {
    await render()
    const first = siteAgentCapabilities(dom.window.document)[0]!
    assert.equal(first.definitions.length, 4)
    const execute = () => first.definitions[0]!.execute(catalogTarget, { signal: first.signal })
    assert.deepEqual(await execute(), { state: 'denied' })
    assert.equal(calls, 1)
    const section = dom.window.document.querySelector('section')!
    for (const [key, value] of [['data-nessie-private', ''], ['hidden', ''], ['aria-disabled', 'true']]) {
      section.setAttribute(key!, value!)
      assert.deepEqual(await execute(), { state: 'unavailable', reason: 'page_target_unavailable' })
      section.removeAttribute(key!)
    }
    section.setAttribute('data-t3-environment', 'removed')
    assert.deepEqual(await execute(), { state: 'unavailable', reason: 'page_target_unavailable' })
    assert.equal(calls, 1)
    await render('replacement-source')
    const second = siteAgentCapabilities(dom.window.document)[0]!
    assert.equal(first.signal.aborted, true)
    assert.notEqual(first.id, second.id)
    await act(async () => { navigate('/computer?source=t3') })
    const third = siteAgentCapabilities(dom.window.document)[0]!
    assert.equal(second.signal.aborted, true)
    assert.notEqual(second.id, third.id)
    await act(async () => retireTeamContent())
    assert.equal(third.signal.aborted, true)
    assert.equal(siteAgentCapabilities(dom.window.document)[0]!.definitions.length, 0)
    await act(async () => root.unmount())
    assert.equal(siteAgentCapabilities(dom.window.document).length, 0)
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
