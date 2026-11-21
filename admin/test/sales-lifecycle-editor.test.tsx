import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { DEFAULT_SALES_STAGES, type SalesStage } from '@nessie/schemas'
import { act, createElement } from 'react'
import { SalesLifecycleEditor } from '../src/components/features/comms/SalesLifecycleEditor'

test('stage editing preserves concurrent changes and remaps an archived stage only on Save', async t => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const { window } = dom
  const restore: (() => unknown)[] = []
  for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement,
    Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    restore.push(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : Reflect.deleteProperty(globalThis, key))
  }
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(window.document.querySelector('#root')!)
  t.after(async () => { await act(() => root.unmount()); window.close(); for (const reset of restore) reset() })
  const writes: { stages: SalesStage[]; version: number; replacements?: Record<string, string> }[] = []
  const settings = { query: { isError: false }, update: { reset() {}, mutate: (draft: typeof writes[number]) => writes.push(draft) } }
  // Only the query/mutation fields consumed by the editor are simulated here.
  const render = (stages: SalesStage[], version: number, canManage = true) => act(() => root.render(
    createElement(SalesLifecycleEditor, { latest: { stages, version, canManage },
      settings: settings as unknown as Parameters<typeof SalesLifecycleEditor>[0]['settings'] })))
  const rows = () => Array.from(window.document.querySelectorAll('fieldset'))
  const click = async (name: string, scope: ParentNode = window.document) => {
    const el = Array.from(scope.querySelectorAll('button')).find(b => b.textContent === name)
    assert.ok(el, name)
    await act(() => el.click())
  }
  await render(DEFAULT_SALES_STAGES, 1)
  assert.equal(rows().length, 7)
  assert.equal(rows()[0].textContent?.includes('Archive stage'), false)
  await click('Move up', rows()[2])
  await click('Archive stage', rows()[1])
  const select = rows()[1].querySelector('select')!
  await act(() => { select.value = 'client'; select.dispatchEvent(new window.Event('change', { bubbles: true })) })
  assert.equal(writes.length, 0)
  await click('Save changes')
  assert.equal(writes[0].version, 1)
  assert.deepEqual(writes[0].replacements, { prospect: 'client' })
  assert.equal(writes[0].stages.some(s => s.key === 'prospect'), false)

  await click('Add stage')
  const latest = DEFAULT_SALES_STAGES.map(s => s.key === 'cold' ? { ...s, label: 'Awaiting reply' } : s)
  await render(latest, 2)
  assert.ok(window.document.querySelector('[role=alert]'))
  assert.equal(rows().length, 7)
  await click('Reapply my text')
  assert.equal(rows().length, 8)
  assert.ok(rows()[1].textContent?.includes('Awaiting reply'))
  assert.ok(rows()[2].textContent?.includes('Prospect'))
  assert.equal(writes.length, 1)
  await render(latest, 2, false)
  assert.equal(rows().length, 0)
  assert.equal(window.document.querySelectorAll('button').length, 0)
  assert.equal(window.document.querySelectorAll('h2').length, 7)
})
