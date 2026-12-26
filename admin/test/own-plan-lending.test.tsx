import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentModelField } from '../src/components/features/agents/designer/AgentModelField'
import type { ChosenModelOption } from '../src/components/features/agents/designer/model-options'
import { useAgentAutosave } from '../src/components/features/agents/page/useAgentAutosave'
import { useAgentConfigForm } from '../src/components/features/agents/page/useAgentConfigForm'
import { useAgentDesigner } from '../src/components/features/agents/designer/useAgentDesigner'
import type { AgentModelOption, AgentRecord } from '../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext } from '../src/providers/auth-session-context'
import { installTestGlobals } from './support/install-test-globals'

// Everyone's work with a team agent on its owner's own Codex spends that owner's plan, so the owner says
// yes to exactly that. The server takes `ownPlanForTeam` for that yes: it may only ever follow a real one.

const own = {
  displayName: 'Codex', localCliEngine: 'codex', localComputerLabel: 'dictator',
  localInferenceHostId: '11111111-1111-4111-8111-111111111111', localManifestDigest: 'a'.repeat(64),
  contextWindowTokens: 100_000, model: 'cli:codex', ownCodex: true, provider: 'local/ollama', source: 'local',
} as unknown as AgentModelOption
const level = { displayName: 'High', model: 'high', provider: 'ledger/openai', source: 'ledger' } as AgentModelOption

const mount = (t: TestContext) => {
  const dom = new JSDOM('<!doctype html><body><main></main></body>', {
    pretendToBeVisual: true, url: 'http://localhost/',
  })
  const { window } = dom
  window.HTMLElement.prototype.scrollIntoView = () => undefined
  const restore = installTestGlobals({
    window, document: window.document, navigator: window.navigator, localStorage: window.localStorage,
    Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
  })
  activateTeamContent({ apiOrigin: 'http://localhost', userId: 'user', organizationId: 'org', teamId: 'team' })
  const root = createRoot(window.document.querySelector('main')!)
  const query = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  t.after(async () => {
    await act(async () => root.unmount())
    query.clear()
    retireTeamContent()
    restore()
    window.close()
  })
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  const sent: { path: string; body: Record<string, unknown> }[] = []
  let refusals = 0
  const write = (answer: unknown) => async (path: string, body: Record<string, unknown>) => {
    sent.push({ path, body })
    if (refusals > 0) {
      refusals -= 1
      throw new Error('The computer did not answer.')
    }
    return answer
  }
  const api = { post: write({ bindingId: 'binding' }), put: write({}), get: async (path: string) => {
    if (path.startsWith('/api/v1/agents/models')) return [own]
    if (path.startsWith('/api/v1/inference/tiers')) return { tiers: [], residency: null }
    if (path.startsWith('/api/v1/inference/local/hosts')) return { hosts: [] }
    return []
  } } as unknown as ApiClient
  const auth = { me: null, token: null } as never
  return {
    render: async (children: ReactNode) => {
      await act(async () => root.render(
        <QueryClientProvider client={query}>
          <ApiClientProvider client={api}>
            <AuthSessionContext.Provider value={auth}>
              <MemoryRouter>{children}</MemoryRouter>
            </AuthSessionContext.Provider>
          </ApiClientProvider>
        </QueryClientProvider>,
      ))
      await settle()
    },
    click: async (find: () => HTMLElement | null | undefined) => {
      const target = find()
      assert.ok(target, 'the control is there')
      await act(async () => target.click())
      await settle()
    },
    document: window.document,
    refuseNext: () => { refusals = 1 },
    sent,
  }
}

const byTestId = (document: Document, id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
const reselect = (document: Document) => byTestId(document, 'local-model-reselect')?.querySelector('button')
const listed = (document: Document) => [...document.querySelectorAll<HTMLElement>('[role="option"]')]
  .find(row => row.textContent?.includes('Codex'))

test('a team agent gets its owner\'s Codex only after their yes, however it is chosen', async t => {
  const { render, click, document } = mount(t)
  const chosen: ChosenModelOption[] = []
  const field = (teamAgent: boolean, selected: AgentModelOption | null) => (
    <AgentModelField loading={false} model={selected?.model ?? ''} needsReselect={selected !== null}
      onSelect={option => chosen.push(option)} options={[own, level]} provider={selected?.provider ?? ''}
      selected={selected} streaming={false} teamAgent={teamAgent} />
  )
  await render(field(true, null))
  await click(() => document.querySelector<HTMLElement>('#agent-model'))
  await click(() => listed(document))
  assert.equal(chosen.length, 0, 'the list asks first')
  await click(() => byTestId(document, 'confirm-dialog-cancel'))
  assert.equal(chosen.length, 0, 'no is no')

  await render(field(true, own))
  await click(() => reselect(document))
  assert.equal(chosen.length, 0, 'choosing it again asks first too')
  await click(() => byTestId(document, 'confirm-dialog-confirm'))
  assert.equal(chosen.length, 1)
  assert.equal(chosen[0]!.ownPlanForTeam, true)

  await render(field(false, own))
  await click(() => reselect(document))
  assert.equal(chosen.length, 2, 'their own private agent needs no such yes')
  assert.equal(chosen[1]!.ownPlanForTeam, undefined)
})

test('choosing it for a private new agent is no yes to the team it is shared with later', async t => {
  const { render, document } = mount(t)
  let form!: ReturnType<typeof useAgentConfigForm>
  const Probe = () => {
    form = useAgentConfigForm({ initialVisibility: 'private' })
    return <output>{form.selectedModel?.displayName}</output>
  }
  const change = (write: () => void) => act(async () => {
    write()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  await render(<Probe />)
  await change(() => form.actions.setName('Builder'))
  await change(() => form.onModelSelect(own))
  assert.equal(document.querySelector('output')!.textContent, 'Codex')
  assert.equal(form.teamAgent, false)
  assert.equal(form.blocker, null, 'a private agent is ready')

  await change(() => form.actions.setVisibility('team'))
  assert.equal(form.teamAgent, true)
  assert.equal(form.localNeedsReselect, true, 'the page asks for the choice again')
  assert.ok(form.blocker, 'Create waits for it')

  await change(() => form.onModelSelect({ ...own, ownPlanForTeam: true }))
  assert.equal(form.localNeedsReselect, false)
  assert.equal(form.blocker, null)

  await change(() => form.onModelSelect(own))
  assert.ok(form.blocker, 'a later choice without the yes takes it back')
})

test('Retry makes the refused choice again, the owner\'s yes with it', async t => {
  const { render, refuseNext, sent } = mount(t)
  const agent = { id: 'agent', name: 'Builder', visibility: 'team' } as AgentRecord
  let page!: ReturnType<typeof useAgentAutosave> & { model: string; name: string }
  const Probe = () => {
    const { actions, state } = useAgentDesigner(undefined, [], agent.id)
    const autosave = useAgentAutosave({ actions, agent, modelOnly: false, selectedModel: undefined, state })
    page = { ...autosave, model: state.model, name: state.name }
    return null
  }
  const change = (write: () => void) => act(async () => {
    write()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  await render(<Probe />)
  refuseNext()
  await change(() => page.edit.model({ ...own, ownPlanForTeam: true }))
  assert.equal(page.status.state, 'failed')
  assert.equal(page.model, '', 'the refused choice is drawn back')
  assert.equal(sent.length, 1)

  await change(() => page.status.onRetry!())
  assert.equal(page.status.state, 'saved')
  assert.equal(page.model, own.model)
  assert.equal(sent[1]!.path, sent[0]!.path)
  assert.deepEqual(sent[1]!.body, sent[0]!.body)
  assert.equal(sent[1]!.body.ownPlanForTeam, true)
  assert.equal(sent.length, 3, 'the agent is saved on the connection it prepared')

  refuseNext()
  await change(() => { page.edit.name('Architect') })
  await change(() => page.edit.commitName())
  assert.equal(page.name, '')
  await change(() => page.status.onRetry!())
  assert.equal(page.name, 'Architect')
  assert.equal(sent.at(-1)!.body.name, 'Architect')
})
