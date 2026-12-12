import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { JSDOM } from 'jsdom'
import { act, createElement as h, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { OwnPayslips } from '../src/components/features/finance/employee/OwnPayslips'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

test('payslips separate requesting a code, optional authenticator entry and a verified period', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  const doc = dom.window.document
  const root = createRoot(doc.getElementById('root')!)
  let requests = 0
  const api = { post: async () => ({ challengeId: String(++requests), twoFactorRequired: requests === 1,
    expiresAt: new Date(Date.now() + 60_000).toISOString() }) } as unknown as ApiClient
  const data = { rows: [], available: true, organizationId: 'org', teamId: 'team', verifiedUntil: null }
  const render = async (payload: ComponentProps<typeof OwnPayslips>['query']['data']) => {
    const query = { data: payload, canUse: () => true, isError: false } as ComponentProps<typeof OwnPayslips>['query']
    const page = h(MemoryRouter, null, h(OwnPayslips, { query }))
    await act(async () => root.render(h(ApiClientProvider, { client: api }, page)))
  }
  try {
    await render(data)
    assert.equal(doc.querySelector('h2')?.textContent, 'Confirm it’s you')
    assert.equal(doc.querySelector('input'), null)
    await act(async () => doc.querySelector('button')!.click())
    assert.equal(doc.querySelector('[role="status"]')?.textContent, 'Your sign-in service sent you a code.')
    const codes = [...doc.querySelectorAll('input')]
    assert.deepEqual(codes.map(input => input.labels?.[0]?.textContent), ['Six-digit code', 'Authenticator code'])
    assert.ok(codes.every(input => input.maxLength === 6 && input.pattern === '[0-9]{6}'))
    const resend = doc.querySelector<HTMLButtonElement>('button[type="button"]')!
    assert.equal(resend.parentElement, doc.querySelector('form button')?.parentElement)
    await act(async () => resend.click())
    assert.equal(requests, 2)
    assert.equal(doc.querySelectorAll('input').length, 1)
    await render({ ...data, verifiedUntil: new Date(Date.now() + 60_000).toISOString(), rows: [{
      id: 'payslip', startOn: '2026-11-01', endOn: '2026-11-30', payOn: '2026-11-27', adjustment: false,
    }] })
    assert.equal(doc.querySelector('form'), null)
    assert.ok(doc.querySelector('tbody button[aria-label]')?.getAttribute('aria-label')?.includes('2026'))
    await render({ ...data, verifiedUntil: new Date(Date.now() - 1000).toISOString() })
    assert.equal(doc.querySelector('tbody'), null)
    assert.ok(doc.querySelector('form'))
  } finally {
    await act(async () => root.unmount())
    restore()
    dom.window.close()
  }
})

test('a payroll export resumes the selected ZIP after confirmation and leaves historical-recipient refusals closed', async t => {
  const { PayrollWorkingPapers } = await import('../src/components/features/finance/payroll/WorkingPapers')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  const doc = dom.window.document
  const root = createRoot(doc.getElementById('root')!)
  const requests: string[] = []
  const downloads: string[] = []
  let refusal: string | null = 'FINANCE_PAYROLL_CONFIRMATION_REQUIRED'
  const api = { post: async (url: string, body: { verification?: { challengeId: string; code: string } }) => {
    assert.equal(url, '/api/v1/finance/me/payslips/verification')
    if (body.verification) {
      assert.deepEqual(body.verification, { challengeId: 'test-code', code: '123456' })
      refusal = null
      return { expiresAt: new Date(Date.now() + 60_000).toISOString() }
    }
    return { challengeId: 'test-code', twoFactorRequired: false, expiresAt: new Date(Date.now() + 60_000).toISOString() }
  } } as unknown as ApiClient
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url)
    return refusal ? Response.json({ error: { code: refusal } }, { status: 403 }) : new Response('complete archive')
  })
  dom.window.HTMLAnchorElement.prototype.click = function () { downloads.push(this.download) }
  Object.assign(dom.window.HTMLInputElement.prototype, { attachEvent: () => undefined, detachEvent: () => undefined })
  const click = async (label: string) => {
    const button = [...doc.querySelectorAll('button')].find(node => node.textContent === label)
    assert.ok(button, label)
    await act(async () => button.click())
  }
  try {
    activateTeamContent({ apiOrigin: 'http://localhost', teamId: 'team', organizationId: 'org', userId: 'person' })
    await act(async () => root.render(h(ApiClientProvider, { client: api },
      h(PayrollWorkingPapers, { selection: { runId: 'chosen' }, canUse: () => true }))))
    await click('Download run ZIP')
    await click('Send a code')
    const input = doc.querySelector('input')!
    await act(async () => {
      input.focus()
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, '123456')
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      input.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }))
    })
    await click('Confirm')
    const path = '/api/v1/finance/payroll/periods/chosen/working-papers'
    assert.deepEqual(requests, [path, path])
    assert.deepEqual(downloads, ['payroll-chosen.zip'])
    refusal = 'FINANCE_PAYROLL_RECIPIENT_CHANGED'
    await click('Download for accountant')
    assert.match(doc.querySelector('[role="alert"]')!.textContent!, /another authori[sz]ed payroll exporter/i)
    assert.equal(doc.querySelector('form'), null)
    assert.equal(downloads.length, 1)
  } finally {
    await act(async () => root.unmount())
    retireTeamContent()
    restore()
    dom.window.close()
  }
})
