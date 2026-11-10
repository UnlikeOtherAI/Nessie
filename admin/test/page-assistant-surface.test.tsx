import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createContext, useContext, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { TabBar } from '../src/components/primitives/TabBar.js'
import { PageAssistantSurface, usePageAssistantContribution } from '../src/components/shared/PageAssistantSurface.js'
import { createSiteAgentRailStore } from '../src/providers/site-agent-rail-store.js'

test('the specialist is a distinct primary choice after Help and Assistant', () => {
  for (const value of ['help', 'page']) {
    const html = renderToStaticMarkup(<TabBar ariaLabel="Page assistance" idPrefix="rail"
      items={[
        { value: 'help', label: 'Help' },
        { value: 'chat', label: 'Assistant' },
        { value: 'page', label: 'Design Assistant', tone: 'primary' },
      ]} onChange={() => undefined} value={value} />)
    assert.equal((html.match(/role="tab"/g) ?? []).length, 3)
    assert.ok(html.indexOf('>Help<') < html.indexOf('>Assistant<'))
    assert.ok(html.indexOf('>Assistant<') < html.indexOf('>Design Assistant<'))
    assert.match(html, /data-tone="primary"[^>]*id="rail-tab-page"/)
    assert.match(html, /aria-controls="rail-tabpanel-page"/)
  }
})

test('moving a specialist into the rail preserves its page providers and state while hidden', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const globals = globalThis as unknown as Record<string, unknown>
  const previous = {
    document: globals.document, window: globals.window, actEnvironment: globals.IS_REACT_ACT_ENVIRONMENT,
  }
  globals.window = dom.window
  globals.document = dom.window.document
  globals.IS_REACT_ACT_ENVIRONMENT = true
  const store = createSiteAgentRailStore()
  const Editor = createContext('missing editor')
  const Specialist = () => {
    const editor = useContext(Editor)
    const [count, setCount] = useState(0)
    return <button onClick={() => setCount(count + 1)} type="button">{editor}: {count}</button>
  }
  const Page = () => {
    const { portal } = usePageAssistantContribution('email', '/email', {
      label: 'Newsletter designer', content: <Specialist />,
    }, store)
    return <Editor.Provider value="email editor">{portal}</Editor.Provider>
  }
  const Rail = ({ hidden }: { hidden: boolean }) => {
    useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
    const assistant = store.pageAssistant('/email')
    return <div hidden={hidden}>{assistant ? <PageAssistantSurface assistant={assistant} /> : null}</div>
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const render = (hidden: boolean) => root.render(<><Page /><Rail hidden={hidden} /></>)
  try {
    await act(async () => render(false))
    const button = dom.window.document.querySelector('button')!
    assert.equal(button.textContent, 'email editor: 0')
    await act(async () => button.click())
    await act(async () => render(true))
    await act(async () => render(false))
    assert.equal(dom.window.document.querySelector('button'), button)
    assert.equal(button.textContent, 'email editor: 1')
  } finally {
    await act(async () => root.unmount())
    assert.equal(store.pageAssistant('/email'), undefined)
    globals.window = previous.window
    globals.document = previous.document
    globals.IS_REACT_ACT_ENVIRONMENT = previous.actEnvironment
    dom.window.close()
  }
})
