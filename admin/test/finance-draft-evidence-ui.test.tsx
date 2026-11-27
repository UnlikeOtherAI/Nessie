import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import type { FinanceDraftEvidencePage, FinanceDraftEvidenceQuery } from '@nessie/schemas'
import { FinanceDraftEvidencePicker, type FinanceDraftEvidencePickerProps } from
  '../src/components/features/finance/evidence/FinanceDraftEvidencePicker'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const source = { kind: 'message' as const, id: id(1) }
const scope = { organizationId: id(2), teamId: id(3), actorId: id(4) }
const request: FinanceDraftEvidenceQuery = { requestId: id(5), source, attachmentIds: [id(6), id(7)],
  search: '', page: 0, pageSize: 10 }
const page: FinanceDraftEvidencePage = { requestId: request.requestId, scope, source, search: '', page: 0,
  pageSize: 10, files: [{ id: id(6), filename: 'same.pdf', mime: 'application/pdf', sizeBytes: '12' },
    { id: id(7), filename: 'same.pdf', mime: 'application/pdf', sizeBytes: '34' }],
  total: 2, coverage: 'provided_source_files' }
const mount = async () => {
  const dom = new JSDOM('<!doctype html><button id="opener">Choose existing file</button><div id="root"></div>',
    { url: 'http://localhost:5455/finance', pretendToBeVisual: true })
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const chosen: string[] = [], changedPages: number[] = []
  let closed = 0, retried = 0
  const initial: FinanceDraftEvidencePickerProps = { open: true, active: true,
    sources: [{ key: 'chosen-message', label: 'Private project message', source }], sourceKey: 'chosen-message',
    request, scope, query: { data: page, isLoading: false, isError: false, refetch: () => { retried++ } },
    onPreview: file => { chosen.push(file.id) }, onClose: () => { closed++ }, onSourceChange: () => undefined,
    onSearchChange: () => undefined, onPageChange: n => { changedPages.push(n) }, onPageSizeChange: () => undefined }
  let props = initial
  const opener = dom.window.document.getElementById('opener')!; opener.focus()
  const render = async (patch: Partial<FinanceDraftEvidencePickerProps> = {}) => {
    props = { ...props, ...patch }
    await act(async () => root.render(h(MemoryRouter, null, h(FinanceDraftEvidencePicker, props))))
  }
  return { dom, chosen, changedPages, render, initial, text: () => dom.window.document.body.textContent ?? '',
    closed: () => closed, retried: () => retried,
    close: async () => {
      await act(async () => root.unmount()); dom.window.close()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    } }
}

test('controlled picker selects the exact duplicate ID and protects portalled source labels and filenames', async () => {
  const ui = await mount()
  try {
    await ui.render()
    const rows = [...ui.dom.window.document.querySelectorAll<HTMLButtonElement>('li button')]
    assert.equal(rows.length, 2)
    assert.ok(rows.every(row => row.closest('[data-nessie-private]')))
    assert.ok(ui.dom.window.document.querySelector('select')?.closest('[data-nessie-private]'))
    assert.equal(ui.dom.window.document.querySelector('input[type="file"]'), null)
    assert.equal(ui.dom.window.document.querySelectorAll('input').length, 1)
    assert.equal(ui.dom.window.document.activeElement?.getAttribute('type'), 'search')
    await act(async () => rows[1]!.click())
    assert.deepEqual(ui.chosen, [id(7)])
    await act(async () => ui.dom.window.document.querySelector('[role="dialog"]')!
      .dispatchEvent(new ui.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    assert.equal(ui.closed(), 1)
    assert.equal(ui.text().includes('storageKey'), false)
    await ui.render({ active: false })
    assert.equal(ui.dom.window.document.activeElement?.id, 'opener')
  } finally { await ui.close() }
})

test('request, source, actor, team, filter and page changes retire old metadata before repaint', async () => {
  const ui = await mount()
  try {
    for (const patch of [
      { request: { ...request, requestId: id(9) } },
      { request: { ...request, search: 'hidden-name' } }, { request: { ...request, page: 1 } },
      { request: { ...request, pageSize: 25 as const } },
      { scope: { ...scope, actorId: id(10) } }, { scope: { ...scope, teamId: id(11) } },
      { sources: [{ key: 'chosen-message', label: 'Other source', source: { ...source, id: id(12) } }] },
      { query: { ...ui.initial.query, data: { ...page, files: [{ ...page.files[0]!, id: id(99) }] } } },
      { query: { ...ui.initial.query, isLoading: true } },
      { query: { ...ui.initial.query, isError: true } },
      { active: false }, { open: false },
    ]) {
      await ui.render(ui.initial); assert.ok(ui.text().includes('same.pdf'))
      await ui.render(patch)
      assert.equal(ui.text().includes('same.pdf'), false)
      assert.equal(ui.dom.window.document.querySelector('li button'), null)
    }
  } finally { await ui.close() }
})

test('empty, unsupported-source, error retry, current paging and selection recheck states stay distinct', async () => {
  const ui = await mount()
  try {
    await ui.render({ sources: [], sourceKey: '', request: null })
    assert.ok(ui.text().includes('First choose a message'))
    assert.ok(ui.text().includes('Unsupported or inaccessible files are omitted'))
    await ui.render({ ...ui.initial, query: { ...ui.initial.query, data: { ...page, files: [], total: 0 } } })
    assert.ok(ui.text().includes('No available files match'))
    await ui.render({ query: { ...ui.initial.query, isError: true } })
    assert.ok(ui.text().includes('Files could not be loaded.'))
    const retry = [...ui.dom.window.document.querySelectorAll('button')].find(button => button.textContent === 'Retry')!
    await act(async () => retry.click()); assert.equal(ui.retried(), 1)
    await ui.render({ ...ui.initial, query: { ...ui.initial.query, data: { ...page, total: 11 } } })
    const next = ui.dom.window.document.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!
    await act(async () => next.click()); assert.deepEqual(ui.changedPages, [1])
    await ui.render({ choosing: true, selectionFailed: true })
    await act(async () => ui.dom.window.document.querySelector<HTMLButtonElement>('li button')!.click())
    assert.deepEqual(ui.chosen, [])
    assert.ok(ui.text().includes('Checking this file'))
    assert.ok(ui.text().includes('This file is no longer available to you'))
  } finally { await ui.close() }
})
