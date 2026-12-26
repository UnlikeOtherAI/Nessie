import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Link, MemoryRouter } from 'react-router-dom'
import { z } from 'zod'
import { makeMe } from '../e2e/live-entitlements/data'
import { FinanceBusinessLine } from '../src/components/features/finance/entities/FinanceBusinessLine'
import { ConnectedFinanceNativeProvider } from '../src/components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { useActiveFinanceEntity } from '../src/facades/finance-entities/active-entity'
import { useFinanceGetRead } from '../src/facades/finance-shared/read'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'

const head = '10000000-0000-4000-8000-0000000000a1'
const branch = '10000000-0000-4000-8000-0000000000b2'

test('the accounts page waits for the business, follows the switcher and keeps it on the next page', async () => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true, url: 'http://localhost/' })
  const { window } = dom
  const descriptors = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    descriptors.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  const root = createRoot(window.document.getElementById('root')!)
  const queries = new QueryClient()
  const me = makeMe()
  me.user.superAdmin = true
  const { organizationId, teamId } = me.context
  const business = (id: string, slug: string, name: string) => ({
    id, organizationId, teamId, slug, bookKey: slug, name, legalName: name, entityKind: 'company', countryCode: 'GB',
    currency: 'GBP', legalForm: null, companyRegistrationNumber: null, taxId: null, vatNumber: null, vatRegistered: false,
    fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/London', isDefault: id === head,
    archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  })
  let answerEntities = () => {}
  const entities = new Promise(resolve => {
    answerEntities = () => resolve({ organizationId, teamId, defaultEntityId: head,
      entities: [business(head, 'head', 'Head Ltd'), business(branch, 'branch', 'Branch Ltd')] })
  })
  const books: string[] = []
  const client = { get: async (path: string) => {
    if (path === '/api/v1/finance/entities') return entities
    if (path.startsWith('/api/v1/finance/cash')) {
      books.push(path)
      return { shown: new URLSearchParams(path.split('?')[1]).get('entityId') }
    }
    throw new Error('Unexpected request ' + path)
  } } as unknown as ApiClient
  function Accounts() {
    const query = useFinanceGetRead(['accounts'], '/api/v1/finance/cash?area=accounts', z.object({ shown: z.string().nullable() }))
    const { selectEntity } = useActiveFinanceEntity()
    return <>
      <FinanceBusinessLine />
      <output>{query.data?.shown ?? 'none'}</output>
      <button type="button" onClick={() => selectEntity(branch)}>Branch</button>
      <Link to="/finance/live/cash/transactions">Next</Link>
    </>
  }
  const shown = () => window.document.querySelector('output')?.textContent
  const line = () => window.document.querySelector('[data-finance-business]')?.getAttribute('data-finance-business')
  const press = (selector: string) => act(async () => {
    window.document.querySelector(selector)!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
  })
  try {
    activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id, organizationId, teamId })
    await act(async () => root.render(<MemoryRouter initialEntries={['/finance/live/cash/accounts']}>
      <ApiClientProvider client={client}><QueryClientProvider client={queries}>
        <AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
          <ConnectedFinanceNativeProvider><Accounts /></ConnectedFinanceNativeProvider>
        </AuthSessionContext.Provider>
      </QueryClientProvider></ApiClientProvider>
    </MemoryRouter>))
    assert.deepEqual(books, [], 'nothing is read before the business is known')
    await act(async () => answerEntities())
    assert.equal(shown(), head)
    assert.equal(line(), 'head')
    await press('button')
    assert.equal(shown(), branch)
    assert.equal(line(), 'branch')
    await press('a')
    assert.equal(shown(), branch, 'a link that names no business keeps the chosen one')
    assert.deepEqual(books.map(path => new URLSearchParams(path.split('?')[1]).get('entityId')), [head, branch])
  } finally {
    await act(async () => { root.unmount(); queries.clear() })
    retireTeamContent()
    window.close()
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
})
