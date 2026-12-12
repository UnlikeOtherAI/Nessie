import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { BoardSharingSection } from '../src/pages/project/settings/BoardSharingSection.js'
import { boardSharingKeys } from '../src/facades/boards/keys.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

test('Edit access opens all four board permissions and saves the selected level', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const root = createRoot(document.getElementById('root')!)
  const session = { me: { context: { teamId: 'source' }, user: { id: 'person' } } } as AuthSessionContextValue
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  const team = { organizationId: 'org', teamId: 'other', label: 'Design', access: 'read', canGrant: true }
  const settings = { teams: [team], canEdit: true }
  cache.setQueryData(boardSharingKeys.board('source', 'person', 'project', 'board'), settings)
  const writes: unknown[] = []
  const api = {
    get: async () => settings,
    put: async (_path: string, body: unknown) => { writes.push(body); return { ok: true } },
  } as unknown as ApiClient
  try {
    await act(async () => root.render(
      <QueryClientProvider client={cache}>
        <AuthSessionContext.Provider value={session}>
          <ApiClientProvider client={api}>
            <BoardSharingSection boardId="board" projectId="project" />
          </ApiClientProvider>
        </AuthSessionContext.Provider>
      </QueryClientProvider>,
    ))
    const pill = Array.from(document.querySelectorAll('span.inline-flex')).find(node => node.textContent === 'Can view')
    assert.ok(pill?.className.includes('--info-soft'))
    const edit = document.querySelector<HTMLButtonElement>('button.admin-button-secondary')
    assert.equal(edit?.textContent, 'Edit access')
    await act(async () => edit!.click())
    const mode = document.querySelector<HTMLSelectElement>('[role="dialog"] select')
    assert.ok(mode)
    assert.deepEqual(Array.from(mode.options, option => option.value), ['read', 'comment', 'contribute', 'write', ''])
    await act(async () => {
      mode.value = 'contribute'
      mode.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
    const save = document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')
    assert.ok(save && !save.disabled)
    await act(async () => save.click())
    assert.deepEqual(writes, [{ organizationId: 'org', teamId: 'other', previousAccess: 'read', access: 'contribute' }])
  } finally {
    await act(async () => root.unmount())
    cache.clear()
    restore()
    dom.window.close()
  }
})
