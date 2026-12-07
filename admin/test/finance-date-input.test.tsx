import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { installLoginRecoveryDom } from './support/login-recovery-dom'
import { renderToStaticMarkup } from 'react-dom/server'
import { FinanceInput } from '../src/components/features/finance/FinanceDateInput'
import { FormField } from '../src/components/shared/FormField'
import { FinanceFieldControl } from '../src/components/features/finance/FinanceFieldControl'
import { financeField } from '../src/facades/finance-presentation'

test('Finance calendar inputs keep form names, local dates, bounds and optional blanks', () => {
  const html = renderToStaticMarkup(h('form', null,
    h('label', null, 'Pay date', h(FinanceInput, { type: 'date', name: 'payOn', defaultValue: '2028-02-29',
      min: '2028-02-01', max: '2028-03-31', required: true })),
    h(FormField, { label: 'Month', children: h(FinanceInput, { type: 'month', name: 'month' }) }),
    h(FinanceFieldControl, { field: financeField('until', 'Statement date', '2026-11-01', { control: 'calendar' }),
      change: () => {} }),
    h(FinanceInput, { type: 'datetime-local', name: 'known', defaultValue: '2026-11-01T01:30' })))
  const { window } = new JSDOM(html)
  try {
    const form = window.document.forms[0]!
    const fields = [...form.querySelectorAll('input')]
    assert.deepEqual(fields.map(field => field.type), ['date', 'month', 'date', 'datetime-local'])
    assert.equal(fields[2]?.labels?.[0]?.textContent, 'Statement date')
    assert.deepEqual([...new window.FormData(form)], [['payOn', '2028-02-29'], ['month', ''], ['known', '2026-11-01T01:30']])
    const day = fields[0]!
    assert.ok(day.validity.valid)
    day.value = '2028-01-31'
    assert.ok(day.validity.rangeUnderflow)
    day.value = '2028-04-01'
    assert.ok(day.validity.rangeOverflow)
    day.value = ''
    assert.ok(day.validity.valueMissing)
  } finally { window.close() }
})

test('a retained incomplete draft date stays visible and correctable', () => {
  const html = renderToStaticMarkup(h(FinanceInput, {
    type: 'date', value: '2026-02-30', name: 'issueDate', onChange: () => {},
  }))
  const { window } = new JSDOM(html)
  try {
    const original = window.document.querySelector<HTMLInputElement>('[name="issueDate"]')!
    assert.equal(original.value, '2026-02-30')
    assert.equal(original.type, 'text')
    assert.ok(window.document.querySelector('input[type="date"]'))
  } finally { window.close() }
})

test('click and picker shortcuts open editable Finance dates without submitting the form', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(h('form', null,
      h(FinanceInput, { type: 'date' }), h(FinanceInput, { type: 'date', readOnly: true }),
      h(FinanceInput, { type: 'text' }))))
    const [day, locked, text] = dom.window.document.querySelectorAll('input')
    let opened = 0
    Object.defineProperty(dom.window.HTMLInputElement.prototype, 'showPicker', { value: () => { opened++ } })
    const key = (input: HTMLInputElement, value: string, altKey = false) => {
      input.focus()
      return input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: value, altKey, cancelable: true, bubbles: true }))
    }
    day!.click()
    for (const value of ['Enter', ' ', 'ArrowDown']) assert.equal(key(day!, value, value === 'ArrowDown'), false)
    assert.equal(opened, 4)
    assert.equal(key(day!, 'Tab'), true)
    locked!.click()
    assert.equal(key(locked!, 'Enter'), true)
    text!.click()
    assert.equal(key(text!, 'Enter'), true)
    assert.equal(opened, 4)
  } finally {
    await act(async () => root.unmount())
    restore()
    dom.window.close()
  }
})
