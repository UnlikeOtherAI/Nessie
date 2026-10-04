import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

// A stored designer draft must survive the designer's own mount. The form
// mirrors its reducer into the draft from an effect; on the mount render that
// reducer still holds the empty baseline, and writing it before the hook's
// restore landed counted as "nothing to store" — which deleted the very
// draft the person came back for (docs/navigation/overview.md §15).

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('a stored agent-designer draft is restored on mount, not wiped by the mount mirror', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  try {
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const { useAgentDesigner } = await import('../src/components/features/agents/designer/useAgentDesigner')
    const { draftKey } = await import('../src/navigation/useDraft')

    activateTeamContent({ apiOrigin: 'https://api.test', userId: 'user', organizationId: 'org', teamId: 'A' })
    const key = draftKey('agent-designer', 'new') as string
    dom.window.localStorage.setItem(key, JSON.stringify({
      effort: 'medium',
      model: '',
      name: 'Draft Agent Probe',
      provider: '',
      role: 'assistant',
      runLimits: { maxCostCents: '', maxIterations: '', maxTokens: '', maxToolCalls: '', maxWallclockMs: '' },
      selectedTools: [],
      streamingField: null,
      systemPrompt: 'Keep going',
      todosEnabled: false,
      visibility: 'team',
    }))

    let seenName = ''
    const Probe = () => {
      const designer = useAgentDesigner()
      seenName = designer.state.name
      return h('p', null, designer.state.name)
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(h(Probe)))
      await settle(act)
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
      assert.equal(seenName, 'Draft Agent Probe')
      const stored = dom.window.localStorage.getItem(key)
      assert.ok(stored && stored.includes('Draft Agent Probe'), `draft still stored: ${stored}`)
    } finally {
    retireTeamContent()
      await act(async () => root.unmount())
    }
  } finally {
    retireTeamContent()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
})

test('the Designer restores its conversation and input without restoring live flags', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  try {
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const { AuthSessionContext } = await import('../src/providers/auth-session-context')
    const { useDesignerChat } = await import('../src/facades/designer/hooks')
    const { useDesignerChatDraft } = await import('../src/components/features/agents/page/useDesignerChatDraft')
    const { draftKey } = await import('../src/navigation/useDraft')

    activateTeamContent({ apiOrigin: 'https://api.test', userId: 'user', organizationId: 'org', teamId: 'A' })
    const key = draftKey('agent-designer-chat', 'new') as string
    dom.window.localStorage.setItem(key, JSON.stringify({
      input: 'Add a short explanation',
      messages: [
        { role: 'user', content: 'Design an agent for release notes.' },
        { role: 'assistant', content: 'I can help shape that.' },
      ],
      streaming: true,
      status: 'Searching the web',
    }))

    const authValue = { token: null } as never
    const formState = {} as Parameters<typeof useDesignerChat>[0]
    const actions = {} as Parameters<typeof useDesignerChat>[1]
    let seenStreaming = false
    let seenStatus: string | null = null
    let updateInput: (value: string) => void = () => undefined
    let seenInput = ''
    let seenMessages: Array<{ content: string; role: string }> = []
    const Probe = () => {
      const draft = useDesignerChatDraft('new')
      const chat = useDesignerChat(formState, actions, [], { draft })
      seenStreaming = chat.streaming
      seenStatus = chat.status
      updateInput = chat.setInput
      seenInput = chat.input
      seenMessages = chat.messages
      return h('p', null, chat.input)
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(h(AuthSessionContext.Provider, { value: authValue }, h(Probe))))
      await settle(act)
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
      assert.equal(seenInput, 'Add a short explanation')
      assert.deepEqual(seenMessages, [
        { role: 'user', content: 'Design an agent for release notes.' },
        { role: 'assistant', content: 'I can help shape that.' },
      ])
      assert.equal(seenStreaming, false)
      assert.equal(seenStatus, null)
      await act(async () => updateInput('Updated explanation'))
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
      const stored = dom.window.localStorage.getItem(key)
      assert.ok(stored)
      assert.equal(stored.includes('streaming'), false)
      assert.equal(stored.includes('status'), false)
    } finally {
      retireTeamContent()
      await act(async () => root.unmount())
    }
  } finally {
    retireTeamContent()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
})
