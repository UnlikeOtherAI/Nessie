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
