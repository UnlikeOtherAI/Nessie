import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { useTabParam } from '../src/navigation/useTabParam'
import { emptyBuffer, emptyContent, newLine } from '../src/facades/finance-drafts/model'
import { DraftLines } from '../src/components/features/finance/drafts/DraftLines'
import { useDraftValidation } from '../src/components/features/finance/drafts/useDraftValidation'

const id = '11111111-1111-4111-8111-111111111111'
const buffer = { ...emptyBuffer(id, true), base: emptyContent({ role: 'business', commercial: {}, reference: {
  organizationId: id, teamId: id, authorityBindingId: id, provider: 'deepcrm', nativeObjectId: 'business', nativeRecordId: 'A',
} }), lines: [{ ...newLine(), description: 'Service', quantity: '1', unitPrice: '12,50' }] }
const tabs = ['parties', 'document', 'lines', 'files'] as const
const Probe = () => {
  const [tab, setTab] = useTabParam('tab', tabs, 'parties')
  const validation = useDraftValidation(buffer, true, tab, setTab)
  return <><button onClick={validation.firstError}>First error</button>
    {tab === 'lines' ? <DraftLines buffer={buffer} disabled={false} change={() => undefined}
      errors={validation.errors} fieldId={validation.fieldId} /> : <p>Document</p>}</>
}

test('first error waits for its URL-backed tab and focuses this editor rather than a retained instance', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: 'http://localhost/finance/live/drafts/' + id, pretendToBeVisual: true,
  })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  dom.window.HTMLElement.prototype.scrollIntoView = () => undefined
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(<MemoryRouter initialEntries={['/?tab=document']}>
      <div aria-hidden="true" data-retained><Probe /></div><div data-current><Probe /></div>
    </MemoryRouter>))
    await act(async () => { dom.window.document.querySelector<HTMLButtonElement>('[data-current] button')!.click() })
    await act(async () => { await new Promise(done => setTimeout(done, 40)) })
    const fields = [...dom.window.document.querySelectorAll<HTMLInputElement>('input')]
    assert.equal(new Set(fields.map(field => field.id)).size, fields.length, 'retained editors need distinct field IDs')
    const price = dom.window.document.querySelector<HTMLInputElement>('[data-current] input[inputmode="decimal"]')!
    // Quantity is valid; the next decimal control is the first rejected price.
    const invalidPrice = dom.window.document.querySelector<HTMLInputElement>('[data-current] input[aria-invalid="true"]')!
    assert.notEqual(price, invalidPrice)
    assert.equal(dom.window.document.activeElement, invalidPrice)
    assert.equal(invalidPrice.value, '12,50')
    const error = dom.window.document.getElementById(invalidPrice.getAttribute('aria-describedby')!)!
    assert.match(error.textContent!, /Use a dot for decimals/)
  } finally {
    await act(async () => root.unmount()); dom.window.close()
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
