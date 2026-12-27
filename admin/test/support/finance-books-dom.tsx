import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { JSDOM } from 'jsdom'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { makeMe } from '../../e2e/live-entitlements/data'
import { ConnectedFinanceNativeProvider } from '../../src/components/features/finance/native-summary/ConnectedFinanceNativeProvider'
import { activateTeamContent, retireTeamContent } from '../../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'

export const head = '10000000-0000-4000-8000-0000000000a1'
export const branch = '10000000-0000-4000-8000-0000000000b2'

/** A Finance page over a team that keeps books for one business or two, in a jsdom document. */
export async function mountFinanceBooks(options: {
  url: string
  page: ReactNode
  businesses?: 'one' | 'two'
  /** What the tab remembered from earlier, as another visit or an archived business would leave it. */
  remembered?: string
  get?: (path: string) => unknown
  post?: (path: string, body: unknown) => unknown
  holdEntities?: boolean
}) {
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
  if (options.remembered)
    window.sessionStorage.setItem('nessie:finance:active-entity:' + teamId, options.remembered)
  const business = (id: string, slug: string, name: string) => ({
    id, organizationId, teamId, slug, bookKey: slug, name, legalName: name, entityKind: 'company', countryCode: 'GB',
    currency: 'GBP', legalForm: null, companyRegistrationNumber: null, taxId: null, vatNumber: null, vatRegistered: false,
    fiscalYearStartMonth: 1, fiscalYearStartDay: 1, reportingTimezone: 'Europe/London', isDefault: id === head,
    archivedAt: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  })
  let answerEntities = () => {}
  const entities = new Promise(resolve => {
    answerEntities = () => resolve({ organizationId, teamId, defaultEntityId: head,
      entities: [business(head, 'head', 'Head Ltd'),
        ...(options.businesses === 'one' ? [] : [business(branch, 'branch', 'Branch Ltd')])] })
  })
  if (!options.holdEntities) answerEntities()
  const client = {
    get: async (path: string, schema?: { parse: (value: unknown) => unknown }) => {
      if (path === '/api/v1/finance/entities') return entities
      const value = options.get?.(path)
      if (value === undefined) throw new Error('Unexpected request ' + path)
      return schema ? schema.parse(value) : value
    },
    post: async (path: string, body: unknown) => options.post?.(path, body),
  } as unknown as ApiClient
  let search = ''
  function Address() {
    search = useLocation().search
    return null
  }
  activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id, organizationId, teamId })
  await act(async () => root.render(<MemoryRouter initialEntries={[options.url]}>
    <ApiClientProvider client={client}><QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={{ me } as AuthSessionContextValue}>
        <ConnectedFinanceNativeProvider>{options.page}<Address /></ConnectedFinanceNativeProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider></ApiClientProvider>
  </MemoryRouter>))
  // Queries report on a timer, and one answer can start the next read.
  const settle = async () => {
    for (let turn = 0; turn < 8; turn++) await act(() => new Promise<void>(resolve => setTimeout(resolve, 0)))
  }
  await settle()
  return {
    organizationId, teamId, document: window.document,
    answerEntities: async () => { await act(async () => answerEntities()); await settle() },
    /** The business the address names, or null when it names none. */
    addressBusiness: () => new URLSearchParams(search).get('entityId'),
    line: () => window.document.querySelector('[data-finance-business]')?.getAttribute('data-finance-business'),
    press: async (element: Element) => {
      await act(async () => {
        element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      await settle()
    },
    close: async () => {
      await act(async () => { root.unmount(); queries.clear() })
      retireTeamContent()
      window.close()
      for (const [name, descriptor] of descriptors) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}
