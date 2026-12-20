import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { AgentDeleteDialog } from '../src/components/features/agents/AgentDeleteDialog'
import { agentKeys } from '../src/facades/agents/keys'
import { channelKeys } from '../src/facades/channels/keys'
import i18n from '../src/i18n/i18n'
import type { AgentRecord } from '../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { installTestGlobals } from './support/install-test-globals'
import { openOverlayIn } from './support/overlay-host'

const AGENT = {
  id: 'agent-1',
  name: 'QA Bot',
} as AgentRecord

test('AgentDeleteDialog closes promptly after DELETE succeeds even when invalidated queries stall or 404', async (t) => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' })
  const { window } = dom
  const restore = installTestGlobals({
    window,
    document: window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    navigator: window.navigator,
  })
  const host = window.document.querySelector('main')!
  const root = createRoot(host)
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    restore()
    window.close()
  })

  activateTeamContent({
    apiOrigin: 'http://localhost',
    userId: 'user-1',
    organizationId: 'org-1',
    teamId: 'team-1',
  })

  const deletedPaths: string[] = []
  const api = {
    delete: async (path: string) => {
      deletedPaths.push(path)
    },
  } as unknown as ApiClient

  // Simulate an active channel query that stalls forever and an active agent
  // query that rejects with 404 after deletion.
  const invalidatedKeys: Array<readonly unknown[]> = []
  t.mock.method(client, 'invalidateQueries', (filters?: { queryKey?: readonly unknown[] }) => {
    const queryKey = filters?.queryKey
    if (queryKey) invalidatedKeys.push(queryKey)
    if (queryKey?.[0] === channelKeys.all[0]) {
      return new Promise<void>(() => {})
    }
    if (queryKey?.[0] === agentKeys.all[0]) {
      return Promise.reject(new ApiClientError('Not found', 'NOT_FOUND', 404))
    }
    return Promise.resolve()
  })

  let closed = 0
  let deleted = 0
  const session = { token: null } as unknown as AuthSessionContextValue

  await act(async () => {
    root.render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={client}>
          <AuthSessionContext.Provider value={session}>
            <ApiClientProvider client={api}>
              <AgentDeleteDialog
                agent={AGENT}
                onClose={() => {
                  closed += 1
                }}
                onDeleted={() => {
                  deleted += 1
                }}
              />
            </ApiClientProvider>
          </AuthSessionContext.Provider>
        </QueryClientProvider>
      </I18nextProvider>,
    )
  })

  const scrim = openOverlayIn(window.document)
  const confirmButton = scrim.querySelector('[data-testid="confirm-dialog-confirm"]') as HTMLButtonElement | null
  assert.ok(confirmButton, 'confirm delete button is rendered')
  assert.equal(confirmButton.disabled, false)

  await act(async () => {
    confirmButton.click()
    await new Promise((resolve) => setTimeout(resolve, 25))
  })

  assert.deepEqual(deletedPaths, ['/api/v1/agents/agent-1?deleteDocuments=true'])
  assert.equal(closed, 1, 'dialog closes promptly after delete succeeds')
  assert.equal(deleted, 1, 'onDeleted callback runs after delete succeeds')
  assert.ok(invalidatedKeys.some((key) => key[0] === agentKeys.all[0]))
  assert.ok(invalidatedKeys.some((key) => key[0] === channelKeys.all[0]))
})
