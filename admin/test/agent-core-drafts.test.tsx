import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { PendingCoreFile } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentCoreDrafts } from '../src/components/features/agents/page/AgentCoreDrafts'
import { useAgentDesigner } from '../src/components/features/agents/designer/useAgentDesigner'
import { useAgentAutosave } from '../src/components/features/agents/page/useAgentAutosave'
import { usePinnedFileVersion } from '../src/components/features/knowledge/usePinnedFileVersion'
import { knowledgeKeys } from '../src/facades/knowledge/keys'
import { agentKeys } from '../src/facades/agents/keys'
import type { AgentRecord } from '../src/lib/api-client'
import { installTestGlobals } from './support/install-test-globals'

const mount = (t: TestContext) => {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/' })
  const { window } = dom
  const restore = installTestGlobals({ window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true,
    HTMLElement: window.HTMLElement, Element: window.Element, navigator: window.navigator })
  const host = window.document.querySelector('main')!
  const root = createRoot(host)
  const query = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, retry: false } },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    query.clear()
    restore()
    window.close()
  })
  return { host, root, query }
}

test('a draft reader may open it, but only an editor may choose the reviewed pair', async t => {
  const { host, root, query } = mount(t)
  const requests: unknown[] = []
  let failure = 0
  const api = { post: async (path: string, body: unknown) => {
    requests.push({ path, body })
    if (failure) throw new ApiClientError('Failed', 'TEST', failure)
  } } as unknown as ApiClient
  const file: PendingCoreFile = { role: 'identity', pageId: 'page', expectedPublishedVersionId: 'v4',
    publishedVersionNumber: 4, draft: { versionId: 'v9', versionNumber: 9, createdAt: '2026-12-15T12:00:00Z',
      authorType: 'user' } }
  const show = (canEdit: boolean, current = file) => act(async () => {
    root.render(
      <QueryClientProvider client={query}>
        <ApiClientProvider client={api}>
          <MemoryRouter>
            <AgentCoreDrafts agentId="agent" canEdit={canEdit} files={[current]} spaceId="space" />
          </MemoryRouter>
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })
  const labels = () => [...host.querySelectorAll('button')].map(button => button.textContent)
  await show(true, { ...file, draft: null })
  assert.deepEqual(labels(), [])
  assert.doesNotMatch(host.textContent!, /v9/)
  assert.match(host.textContent!, /read every version/)
  await show(false)
  assert.deepEqual(labels(), ['Open draft'])
  await show(true)
  assert.match(host.textContent!, /AGENTS.md v4.*draft v9/)
  assert.deepEqual(labels(), ['Open draft', 'Use draft v9', 'Keep current version'])
  const click = async (index: number) => act(async () => {
    host.querySelectorAll('button')[index]!.click()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  await click(1)
  assert.match(host.textContent!, /A person saved draft v9.*2026.*Use draft v9\?/)
  assert.deepEqual(labels(), ['Open draft', 'Confirm', 'Cancel'])
  await show(true, { ...file, draft: { ...file.draft!, versionNumber: 10, versionId: 'v10' } })
  assert.deepEqual(labels(), ['Open draft', 'Use draft v10', 'Keep current version'])
  assert.equal(requests.length, 0, 'refresh invalidates an open confirmation')
  await click(1)
  await show(true, { ...file, draft: { ...file.draft!, versionNumber: 10, versionId: 'another-v10' } })
  assert.deepEqual(labels(), ['Open draft', 'Use draft v10', 'Keep current version'],
    'a collapsed autosave may reuse the same number with a new version ID')
  await show(true)
  for (const [i, action] of ['publish_draft', 'keep_published'].entries()) {
    await click(i + 1)
    await click(1)
    assert.deepEqual(requests[i], { path: '/api/v1/agents/agent/core-documents/reconcile',
      body: { role: 'identity', pageId: 'page', expectedPublishedVersionId: 'v4',
        expectedLatestVersionId: 'v9', expectedDraftRevision: 0, action } })
  }
  const failures = [[403, /permission/], [409, /file may have changed/], [503, /Something went wrong/]] as const
  for (const [status, copy] of failures) {
    failure = status
    await click(1)
    await click(1)
    assert.match(host.querySelector('[role=alert]')!.textContent!, copy)
    assert.equal(labels().includes('Retry'), status === 503)
  }
  failure = 0
  await click(3)
  assert.deepEqual(requests.at(-1), requests[0])
  assert.equal(host.querySelector('[role=alert]'), null)
})

for (const code of ['AGENT_CORE_STALE', 'AGENT_CORE_DRAFT_PENDING']) {
  test(`About invalidates the documents and withholds Retry after ${code}`, async t => {
    const { root, host, query } = mount(t)
    const agent = { id: 'agent' } as AgentRecord
    const key = agentKeys.documents(agent.id)
    query.setQueryData(key, {})
    let attempts = 0
    const api = { put: async () => {
      attempts++
      throw new ApiClientError('Conflict', code, 409)
    } } as unknown as ApiClient
    const Editor = () => {
      const { actions, state } = useAgentDesigner(undefined, [], agent.id)
      const { edit, status } = useAgentAutosave({ actions, state, agent, modelOnly: false, selectedModel: undefined })
      return <>
        <button onClick={() => { edit.systemPrompt('Keep these words'); edit.commitText() }}>Edit</button>
        <output>{status.error}</output>
        {status.onRetry && <button onClick={status.onRetry}>Retry</button>}
      </>
    }
    await act(async () => root.render(
      <QueryClientProvider client={query}>
        <ApiClientProvider client={api}><Editor /></ApiClientProvider>
      </QueryClientProvider>,
    ))
    await act(async () => {
      host.querySelector('button')!.click()
      await new Promise(resolve => setTimeout(resolve, 20))
    })
    assert.equal(attempts, 1)
    assert.equal(query.getQueryState(key)?.isInvalidated, true)
    assert.match(host.querySelector('output')!.textContent!, code === 'AGENT_CORE_STALE'
      ? /file may have changed/ : /Copy your edits/)
    assert.equal(host.querySelectorAll('button').length, 1)
  })
}

test('resolving one of two pending files preserves the other edit and conflict', async t => {
  const { root, host, query } = mount(t)
  const agent = { id: 'agent' } as AgentRecord
  const api = { put: async () => {
    throw new ApiClientError('Conflict', 'AGENT_CORE_DRAFT_PENDING', 409)
  } } as unknown as ApiClient
  const files: PendingCoreFile[] = (['identity', 'working_rules'] as const).map(role => ({
    role, pageId: role, expectedPublishedVersionId: 'old', publishedVersionNumber: 1, draft: null,
  }))
  const Editor = ({ resolved }: { resolved: number }) => {
    const { actions, state } = useAgentDesigner(undefined, [], agent.id)
    const { edit, status } = useAgentAutosave({ actions, state, agent, modelOnly: false, selectedModel: undefined,
      pendingFiles: files.slice(resolved),
      coreDocuments: files.map((file, i) => ({ role: file.role, markdown: i < resolved ? 'Reviewed ' + i : '' })) })
    return <>
      <button onClick={() => { edit.speakingStyle('Local words'); edit.commitText() }}>Edit</button>
      <output>{state.systemPrompt}|{state.speakingStyle}|{status.error}|{status.state}</output>
    </>
  }
  const show = (resolved: number) => act(async () => root.render(
    <QueryClientProvider client={query}>
      <ApiClientProvider client={api}><Editor resolved={resolved} /></ApiClientProvider>
    </QueryClientProvider>,
  ))
  await show(0)
  await act(async () => {
    host.querySelector('button')!.click()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  await show(1)
  assert.match(host.querySelector('output')!.textContent!, /Reviewed 0\|Local words\|.*Copy your edits.*failed/)
  await show(2)
  assert.equal(host.querySelector('output')!.textContent, 'Reviewed 0|Reviewed 1||idle')
})

const mountAbout = async (t: TestContext, refuseFirst = false) => {
  const { root, query } = mount(t)
  const agent = { id: 'agent', name: 'Delivery', role: 'Tracks parcels' } as AgentRecord
  const writes: object[] = []
  const api = { put: async (_path: string, body: object) => {
    writes.push(body)
    if (refuseFirst && writes.length === 1) throw new Error('First save refused')
    return { ...agent, ...body }
  } } as unknown as ApiClient
  let current!: ReturnType<typeof useAgentAutosave> & { state: ReturnType<typeof useAgentDesigner>['state'] }
  const Editor = () => {
    const { actions, state } = useAgentDesigner({ name: agent.name, role: agent.role }, [], agent.id)
    const form = useAgentAutosave({ actions, state, agent, modelOnly: false, selectedModel: undefined })
    current = { ...form, state }
    return null
  }
  await act(async () => root.render(
    <QueryClientProvider client={query}>
      <ApiClientProvider client={api}><Editor /></ApiClientProvider>
    </QueryClientProvider>,
  ))
  return { agent, form: () => current, root, writes }
}

test('leaving About fields saves only personal edits and never accepts a Designer proposal', async t => {
  const { form, root, writes } = await mountAbout(t)
  await act(async () => {
    form().assistantActions.applyToolCall('set_role', { role: 'Answers delivery questions' })
    form().assistantActions.dispatch({ type: 'set_name', name: 'Dispatcher' })
  })
  await act(async () => {
    form().edit.commitRole()
    form().edit.commitName()
  })
  assert.deepEqual(writes, [])
  assert.equal(form().status.state, 'idle')
  assert.deepEqual(form().proposal.fields, ['role', 'name'])
  await act(async () => {
    form().edit.role('Checks delivery times')
    form().edit.commitRole()
  })
  assert.deepEqual(writes, [{ role: 'Checks delivery times' }])
  assert.deepEqual(form().proposal.fields, ['name'])
  await act(async () => form().proposal.apply())
  assert.deepEqual(writes[1], { name: 'Dispatcher' })
  await act(async () => {
    form().edit.name('Partial')
    form().edit.name(' ')
    form().edit.role('Keeps the team informed')
  })
  // Closing the screen before the timer fires can unmount the input without a blur.
  await act(async () => root.render(null))
  assert.deepEqual(writes.slice(2), [{ role: 'Keeps the team informed' }])
})

test('Retry saves the refused words while a newer Designer suggestion still awaits Apply', async t => {
  const { form, writes } = await mountAbout(t, true)
  await act(async () => {
    form().edit.name('Parcel desk')
    form().edit.systemPrompt('Check the delivery date.')
    form().edit.commitText()
  })
  assert.equal(form().status.state, 'failed')
  await act(async () => {
    form().assistantActions.applyToolCall('set_name', { name: 'Dispatcher' })
    form().assistantActions.applyToolCall('set_system_prompt', { content: 'Ask for the tracking code.' })
    form().assistantActions.dispatch({ type: 'append_system_prompt', chunk: ' Check it twice.' })
  })
  await act(async () => form().status.onRetry!())
  const personal = { name: 'Parcel desk', systemPrompt: 'Check the delivery date.' }
  assert.deepEqual(writes, [personal, personal])
  assert.equal(form().state.name, 'Dispatcher')
  assert.equal(form().state.systemPrompt, 'Ask for the tracking code. Check it twice.')
  assert.deepEqual(form().proposal.fields, ['name', 'systemPrompt'])
  await act(async () => form().proposal.discard())
  assert.equal(form().state.name, personal.name)
  assert.equal(form().state.systemPrompt, personal.systemPrompt)
  assert.deepEqual(form().proposal.fields, [])
  assert.equal(writes.length, 2)
})

test('a suggestion during typing cannot overwrite the personal draft on discard or beat Apply on exit', async t => {
  const { agent, form, root, writes } = await mountAbout(t)
  await act(async () => {
    form().edit.role('Checks dispatch times')
    form().edit.name('Parcel desk')
  })
  await act(async () => form().assistantActions.applyToolCall('set_role', { role: agent.role }))
  assert.deepEqual(form().proposal.fields, ['role'], 'the stored value would replace a pending local edit')
  await act(async () => form().proposal.discard())
  assert.equal(form().state.name, 'Parcel desk')
  assert.equal(form().state.role, 'Checks dispatch times')
  await act(async () => form().assistantActions.applyToolCall('set_name', { name: 'Dispatcher' }))
  await act(async () => form().proposal.apply())
  await act(async () => root.render(null))
  assert.deepEqual(writes, [{ name: 'Dispatcher', role: 'Checks dispatch times' }])
})

test('a pin the cached history lacks stays loading until its own read answers', async t => {
  const { root, host, query } = mount(t)
  query.setQueryData(knowledgeKeys.versions('page'), [{ pageId: 'page', id: 'old' }])
  const exact = Promise.withResolvers<unknown>()
  const api = { get: () => exact.promise } as unknown as ApiClient
  const Preview = () => {
    const { pinned, loading } = usePinnedFileVersion('page', null, 'reviewed')
    return <output>{pinned?.id ?? (loading ? 'loading' : 'unavailable')}</output>
  }
  await act(async () => root.render(
    <QueryClientProvider client={query}>
      <ApiClientProvider client={api}><Preview /></ApiClientProvider>
    </QueryClientProvider>,
  ))
  assert.equal(host.textContent, 'loading')
  await act(async () => {
    exact.resolve({ pageId: 'page', id: 'reviewed' })
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.equal(host.textContent, 'reviewed')
})
