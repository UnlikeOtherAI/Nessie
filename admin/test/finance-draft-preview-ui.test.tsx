import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { makeMe } from '../e2e/live-entitlements/data'
import { FinanceDraftEvidencePreview } from '../src/components/features/finance/evidence/FinanceDraftEvidencePreview'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const mount = async () => {
  const dom = new JSDOM('<!doctype html><button id="opener">Preview file</button><div id="root"></div>',
    { url: 'http://localhost:5455/finance', pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  const paths: string[] = [], tokens: Array<string | null> = []
  let blocked = false, hold: Promise<void> | null = null
  let release: () => void = () => undefined
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true, fetch: async (url: string, options: RequestInit) => {
      const path = new URL(url, 'http://localhost')
      paths.push(path.pathname + path.search); tokens.push(new Headers(options.headers).get('authorization'))
      if (hold) await hold
      return new Response(path.pathname.includes(id(2)) ? 'SECOND PRIVATE BODY' : 'FIRST PRIVATE BODY',
        { status: blocked ? 403 : 200, headers: { 'content-type': 'text/plain' } })
    } })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const me = makeMe('member'); me.user.superAdmin = true
  activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
    organizationId: me.context.organizationId, teamId: me.context.teamId! })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let links = 0, closed = 0
  const render = async (n = 1, active = true) => act(async () => root.render(h(MemoryRouter, null,
    h(AuthSessionContext.Provider, { value: { me, token: 'preview-token' } as AuthSessionContextValue },
      active ? h(FinanceDraftEvidencePreview, { key: n,
        file: { id: id(n), filename: 'same.txt', mime: 'text/plain', sizeBytes: n === 1 ? '18' : '19' },
        path: '/api/v1/finance/drafts/evidence/ticket/' + id(9) + '/files/' + id(n), label: 'Private work evidence',
        onClose: () => { closed++ }, onLink: () => { links++ } }) : null))))
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (condition: () => boolean) => {
    for (let i = 0; i < 80 && !condition(); i++) await flush()
    assert.ok(condition(), 'Expected preview state did not arrive')
  }
  const button = (text: string) => [...dom.window.document.querySelectorAll<HTMLButtonElement>('button')]
    .find(item => item.textContent === text)
  dom.window.document.getElementById('opener')!.focus()
  return { dom, render, paths, tokens, waitFor, button, links: () => links, closed: () => closed,
    block: (value: boolean) => { blocked = value },
    hold: () => { hold = new Promise<void>(done => { release = done }) }, release: () => { hold = null; release() },
    close: async () => {
      hold = null; release()
      await act(async () => root.unmount()); retireTeamContent(); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    } }
}

test('same-name previews load exact authenticated paths and keep the portalled name/body private', async () => {
  const ui = await mount()
  try {
    for (const n of [1, 2]) {
      await ui.render(n)
      await ui.waitFor(() => ui.button('Link this file')?.disabled === false)
      const panel = ui.dom.window.document.querySelector('[data-testid="attachment-viewer"]')!
      assert.ok(panel.matches('[data-nessie-private]'))
      assert.ok(panel.textContent?.includes(n === 1 ? 'FIRST PRIVATE BODY' : 'SECOND PRIVATE BODY'))
      assert.ok(panel.textContent?.includes('Source: Private work evidence'))
      assert.ok(ui.paths.at(-1)?.includes('/files/' + id(n) + '?requestId='))
      assert.equal(ui.tokens.at(-1), 'Bearer preview-token')
      await act(async () => ui.button('Link this file')!.click())
    }
    assert.equal(ui.links(), 2)
    const generation = ui.paths.at(-1)
    await ui.render(2, false); await ui.render(2)
    await ui.waitFor(() => ui.button('Link this file')?.disabled === false)
    assert.notEqual(ui.paths.at(-1), generation, 'Every reopen reauthorises instead of reusing a delivered blob path')
  } finally { await ui.close() }
})

test('failed preview bytes cannot accept a link; unmount retires held bytes and the old link control', async () => {
  const ui = await mount()
  try {
    ui.block(true); await ui.render()
    await ui.waitFor(() => ui.dom.window.document.body.textContent?.includes('unavailable') ?? false)
    assert.equal(ui.button('Link this file')?.disabled, true)
    await act(async () => ui.button('Link this file')!.click()); assert.equal(ui.links(), 0)
    ui.block(false); ui.hold(); await ui.render(2)
    const retired = ui.button('Link this file')!
    assert.equal(retired.disabled, true)
    await ui.render(2, false); ui.release()
    await act(async () => retired.click())
    assert.equal(ui.links(), 0)
    assert.equal(ui.dom.window.document.querySelector('[data-testid="attachment-viewer"]'), null)
    assert.equal(ui.dom.window.document.body.textContent?.includes('SECOND PRIVATE BODY'), false)
  } finally { await ui.close() }
})
