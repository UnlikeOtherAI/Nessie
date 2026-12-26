import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'

import { AuditFilters } from '../src/components/features/audit/AuditFilters.js'
import { readAuditFilters } from '../src/components/features/audit/audit-filters.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { teamKeys } from '../src/facades/team/keys.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()

const apiClient = {
  delete: async () => ({}), get: () => new Promise(() => {}), patch: async () => ({}), post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

test('Where offers the selected team and its projects, never another team', () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  // The directory lists every team the viewer belongs to; the trail holds only the selected one's.
  client.setQueryData(teamKeys.all, [{ id: 'team-here', name: 'Design' }, { id: 'team-other', name: 'Sales' }])
  client.setQueryData(projectKeys.all, [{ id: 'project-here', name: 'Rebrand' }])
  try {
    const markup = renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(AuthSessionContext.Provider,
          { value: { me: { context: { teamId: 'team-here' } } } as unknown as AuthSessionContextValue },
          createElement(ApiClientProvider, { client: apiClient },
            createElement(AuditFilters, {
              enabled: true,
              filters: readAuditFilters(new URLSearchParams(), 'all'),
              onChange: () => undefined,
              onClear: () => undefined,
              onOutcome: () => undefined,
              onWhere: () => undefined,
              outcome: 'all',
              total: 0,
            }))))))
    assert.match(markup, /<option value="team:team-here">Design<\/option>/)
    assert.doesNotMatch(markup, /team-other|Sales/)
    assert.match(markup, /<option value="project:project-here">Rebrand<\/option>/)
  } finally {
    client.clear()
  }
})
