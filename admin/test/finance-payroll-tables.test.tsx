import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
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
        assert.deepEqual(headings, ['Pay period', 'Pay day', 'Status'])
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
