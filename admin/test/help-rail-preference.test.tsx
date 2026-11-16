import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { useHelpRailMode, useHelpRailPreference } from '../src/hooks/useHelpRailPreference.js'
import { SiteAgentDrawerContext, useSiteAgentRail } from '../src/providers/site-agent-context.js'

for (const refused of [false, true]) test(`all mounted and returning pages share the drawer (storage refused: ${refused})`, async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://nessie.example/' })
  const globals = globalThis as unknown as Record<string, unknown>
  const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globals, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.localStorage.setItem('nessie.help.computers-home', 'open')
  dom.window.localStorage.setItem('nessie.help.agent-detail', 'closed')
  if (refused) Object.defineProperty(dom.window, 'localStorage', { get: () => { throw new Error('refused') } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  const Visibility = ({ mode }: { mode: string }) => {
    const { open } = useSiteAgentRail('/fixture')
    return <output>{`${open}:${mode}`}</output>
  }
  const Page = ({ name }: { name: string }) => {
    const rail = useHelpRailPreference()
    const assistant = useHelpRailMode('page', name)
    // A stale chat-visible flag must never override the shared closed choice.
    return <SiteAgentDrawerContext.Provider value={{ enabled: true, ...assistant, fallbackOpen: rail.open,
      globalRail: true, chatOpen: true, closeFallback: () => rail.setOpen(false),
      show: () => rail.setOpen(true), registerRail: () => () => undefined }}><div data-page={name}>
      <Visibility mode={assistant.mode} />
      <button onClick={() => rail.setOpen(!rail.open)}>Toggle</button>
      <button onClick={() => assistant.setMode('help')}>Help</button>
      <button onClick={() => assistant.setMode('chat')}>Assistant</button>
    </div></SiteAgentDrawerContext.Provider>
  }
  const state = () => [...dom.window.document.querySelectorAll('output')].map(node => node.textContent)
  const click = async (index: number) => act(async () => { dom.window.document.querySelectorAll('button')[index]!.click() })
  try {
    await act(async () => root.render(<><Page name="agents" /><Page name="computers" /></>))
    assert.deepEqual(state(), ['false:page', 'false:page'])
    await act(async () => root.render(<><Page name="computers" /><Page name="agents" /></>))
    assert.deepEqual(state(), ['false:page', 'false:page'])
    await click(0)
    await act(async () => root.render(<><Page name="agents" /><Page name="computers" /></>))
    assert.deepEqual(state(), ['true:chat', 'true:chat'])
    await click(1)
    assert.deepEqual(state(), ['true:help', 'true:help'])
    await click(3)
    await click(5)
    assert.deepEqual(state(), ['false:chat', 'false:chat'])
    await act(async () => root.render(<Page key="returning" name="agents" />))
    assert.deepEqual(state(), ['false:chat'])
    if (!refused) assert.deepEqual(JSON.parse(dom.window.localStorage.getItem('nessie.help.rail')!),
      { open: false, mode: 'chat' })
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globals[key]
    }
    dom.window.close()
  }
})

test('a fresh window restores the shared preference and ignores old per-page memories', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://nessie.example/' })
  const globals = globalThis as unknown as Record<string, unknown>
  const previous = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key =>
    [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globals, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  dom.window.localStorage.setItem('nessie.help.rail', JSON.stringify({ open: false, mode: 'help' }))
  const root = createRoot(dom.window.document.getElementById('root')!)
  const Page = () => {
    const rail = useHelpRailPreference(true, true)
    const assistant = useHelpRailMode('chat')
    return <output>{`${rail.open}:${assistant.mode}`}</output>
  }
  try {
    await act(async () => root.render(<Page />))
    assert.equal(dom.window.document.querySelector('output')!.textContent, 'false:help')
  } finally {
    await act(async () => root.unmount())
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globals[key]
    }
    dom.window.close()
  }
})
