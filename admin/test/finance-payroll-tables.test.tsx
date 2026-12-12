import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { teamKeys } from '../src/facades/team/keys'
import { PayrollPeople } from '../src/components/features/finance/payroll/People'
import { PayrollRuns } from '../src/components/features/finance/payroll/Runs'
import type { PayrollSession } from '../src/components/features/finance/payroll/shared'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

test('payroll directories keep the employer column for legacy, unknown and mixed employers', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  const doc = dom.window.document
  const root = createRoot(doc.getElementById('root')!)
  const cache = new QueryClient()
  const api = {} as ApiClient
  const employers = ['North', 'South'].map(name => ({
    id: name, legalName: name, nextPeriod: null, country: 'GB', departments: [],
  }))
  const render = async (dir: 'people' | 'runs', ids: Array<string | null>) => {
    const session: PayrollSession = { refresh() {}, canUse: () => true, home: {
      organizationId: 'org', teamId: 'team', actions: [], allowedCommands: [], peopleVisible: true, runsVisible: true,
      filing: 'unsupported', payment: 'unsupported', employers,
      employees: ids.map((employerId, n) => ({ id: String(n), employerId, employeeNumber: String(n), terms: [] })),
      periods: ids.map((employerId, n) => ({ id: String(n), employerId: employerId ?? undefined, version: 1,
        startOn: '2026-11-01', endOn: '2026-11-30', payOn: '2026-11-27', currency: 'GBP', status: 'draft',
        correctsPeriodId: null, reason: null })),
    } }
    const view = dir === 'people' ? h(PayrollPeople, { session }) : h(PayrollRuns, { session })
    await act(async () => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: cache },
      h(ApiClientProvider, { client: api }, view)))))
    return [...doc.querySelectorAll('thead th')].map(th => th.textContent)
  }
  try {
    for (const dir of ['runs', 'people'] as const) {
      const headings = await render(dir, ['North', 'North'])
      assert.ok(!headings.includes('Employer'))
      if (dir === 'runs') {
        assert.deepEqual(headings, ['Period', 'Payday', 'Status'])
        assert.equal(doc.querySelector('table')?.dataset.stack, 'sm')
      } else {
        assert.ok(headings.includes('Job title'))
        assert.match(doc.body.textContent ?? '', /Needs details/)
      }
      for (const ids of [[null, null], ['unknown'], ['North', null], ['North', 'South']]) {
        assert.equal((await render(dir, ids)).at(-1), 'Employer')
      }
    }
  } finally {
    await act(async () => root.unmount())
    cache.clear()
    restore()
    dom.window.close()
  }
})

test('payroll people show the current roster name and require a deliberate change before saving a link', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/finance' })
  const restore = installLoginRecoveryDom(dom)
  const doc = dom.window.document
  const root = createRoot(doc.getElementById('root')!)
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } })
  cache.setQueryData(teamKeys.fullRoster('team', 'ACTIVE'), [{ uoaSub: 'person-ref', displayName: 'Avery Moss' }])
  const person = { id: 'employee', employeeNumber: 'P-125', payslipName: 'Avery Grey', uoaSubject: 'person-ref', employerId: null, terms: [] }
  const session: PayrollSession = { refresh() {}, canUse: () => true, home: {
    organizationId: 'org', teamId: 'team', actions: [], allowedCommands: ['member'], peopleVisible: true, runsVisible: false,
    filing: 'unsupported', payment: 'unsupported', employers: [], employees: [person], periods: [],
  } }
  const view = (detail: boolean) => h(MemoryRouter, null, h(QueryClientProvider, { client: cache },
    h(ApiClientProvider, { client: {} as ApiClient }, h(PayrollPeople, { session, ...(detail && { person }) }))))
  const button = (label: string) => [...doc.querySelectorAll('button')].find(item => item.textContent === label)!
  try {
    await act(async () => root.render(view(false)))
    assert.match(doc.querySelector('tbody')?.textContent ?? '', /Avery Grey · P-125/)
    assert.ok(!doc.body.textContent?.includes('Avery Moss'))
    await act(async () => root.render(view(true)))
    await act(async () => button('Change team member').click())
    assert.equal(button('Save details').disabled, true)
    await act(async () => button('Unlink team member').click())
    assert.equal(button('Save details').disabled, false)
    await act(async () => button('Cancel').click())
    assert.match(doc.body.textContent ?? '', /Avery Moss/)
    assert.equal(doc.body.textContent?.includes('person-ref'), false)
  } finally {
    await act(async () => root.unmount())
    cache.clear()
    restore()
    dom.window.close()
  }
})
