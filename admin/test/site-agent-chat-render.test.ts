import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { SiteAgentChat } from '../src/components/shared/SiteAgentChat'
import { SiteAgentContext, type SiteAgentContextValue } from '../src/providers/site-agent-context'

const withChat = async (run: (fixture: {
  dom: JSDOM
  draw: (patch: Partial<SiteAgentContextValue>) => Promise<void>
  sent: string[]
  saved: string[]
  stopped: () => number
}) => Promise<void>) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const sent: string[] = []
  const saved: string[] = []
  let stopped = 0
  let value: SiteAgentContextValue = {
    enabled: true, canTeach: true, procedureCandidate: null, mode: 'chat', setMode: () => undefined,
    show: () => undefined, fallbackOpen: true, closeFallback: () => undefined, registerRail: () => () => undefined,
    messages: [], busy: false, error: null, send: async (message) => { sent.push(message) },
    stop: () => { stopped += 1 }, saveProcedure: async (candidate) => { saved.push(candidate) },
    saving: false, saved: null,
  }
  const draw = async (patch: Partial<SiteAgentContextValue>) => {
    value = { ...value, ...patch }
    await act(async () => root.render(h(SiteAgentContext.Provider, { value }, h(SiteAgentChat))))
  }
  try {
    await draw({})
    await run({ dom, draw, sent, saved, stopped: () => stopped })
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

test('site chat identifies both speakers and renders message contents as text', async () => withChat(async ({ dom, draw }) => {
  await draw({ messages: [{ role: 'user', content: 'Open projects.' },
    { role: 'assistant', content: 'A <script> cannot become markup.' }] })
  const document = dom.window.document
  const user = document.querySelector('[data-site-agent-message="user"]')!
  const assistant = document.querySelector('[data-site-agent-message="assistant"]')!
  assert.equal(user.getAttribute('aria-label'), 'You')
  assert.equal(assistant.getAttribute('aria-label'), 'Nessie')
  assert.ok(user.classList.contains('self-end'))
  assert.ok(assistant.classList.contains('self-start'))
  assert.equal(assistant.querySelector('p')?.textContent, 'A <script> cannot become markup.')
  assert.equal(document.querySelectorAll('script').length, 0)
  assert.equal(document.querySelector('[role="log"]')?.getAttribute('aria-live'), 'polite')
}))

test('written Finance Help is visibly attributed to its source', async () => withChat(async ({ dom, draw }) => {
  await draw({ messages: [{ role: 'assistant', source: 'finance-help', content: 'Choose **Freeze export**.' }] })
  const guide = dom.window.document.querySelector('[data-site-agent-message-source="finance-help"]')
  assert.equal(guide?.getAttribute('aria-label'), 'Finance Help')
  assert.equal(guide?.querySelector('span')?.textContent, 'Finance Help')
  assert.equal(guide?.querySelector('strong')?.textContent, 'Freeze export')
}))

test('site chat renders Markdown with lists, emphasis, code, links and tables', async () => withChat(async ({ dom, draw }) => {
  await draw({ messages: [{ role: 'user', content: '**Check stock**' }, { role: 'assistant', content: [
    '## Current stock', '**Five** units and *one* proposal.', '- First item\n- Second item',
    '`stock = 5`', '[Open stock](https://example.com/stock)',
    '| Item | Quantity |\n| --- | --- |\n| Flour | 5 |', '```json\n{"stock":5}\n```',
  ].join('\n\n') }] })
  const document = dom.window.document
  const body = document.querySelector('[data-site-agent-message="assistant"]')!
  assert.equal(document.querySelector('[data-site-agent-message="user"] strong')?.textContent, 'Check stock')
  assert.equal(body.querySelector('h2')?.textContent, 'Current stock')
  assert.equal(body.querySelector('strong')?.textContent, 'Five')
  assert.equal(body.querySelector('em')?.textContent, 'one')
  assert.equal(body.querySelectorAll('li').length, 2)
  assert.equal(body.querySelector('table tbody td')?.textContent, 'Flour')
  assert.equal(body.querySelector('pre code')?.textContent?.trim(), '{"stock":5}')
  const link = body.querySelector('a')!
  assert.equal(link.getAttribute('href'), 'https://example.com/stock')
  assert.equal(link.getAttribute('rel'), 'noreferrer noopener')
}))

test('site Markdown cannot load images, execute HTML or offer team diagram writes', async () => withChat(async ({ dom, draw }) => {
  await draw({ messages: [{ role: 'assistant', content: [
    '![beacon](https://attacker.example/pixel)',
    '![private](/api/attachments/22222222-2222-4222-8222-222222222222)',
    '<script>alert(1)</script>', '[bad](javascript:alert(1))', '```mermaid\ngraph TD; A-->B\n```',
  ].join('\n\n') }] })
  const body = dom.window.document.querySelector('[data-site-agent-message="assistant"]')!
  assert.equal(body.querySelectorAll('img,script,iframe,[data-attachment-src]').length, 0)
  assert.equal(body.querySelectorAll('[data-testid="blocked-remote-image"]').length, 2)
  assert.equal(body.querySelector('a')?.getAttribute('href')?.startsWith('javascript:'), false)
  assert.equal(body.querySelector('pre code')?.textContent?.trim(), 'graph TD; A-->B')
  assert.equal(body.querySelectorAll('button').length, 0)
}))

test('site chat sends Enter, preserves Shift+Enter and composition, and refuses a busy send',
  async () => withChat(async ({ dom, draw, sent }) => {
    const field = dom.window.document.querySelector('textarea')!
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(field, 'Help with this page')
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
    const press = async (options: KeyboardEventInit = {}) => act(async () => {
      field.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...options }))
    })
    await press({ shiftKey: true })
    await press({ isComposing: true })
    assert.deepEqual(sent, [])
    await draw({ busy: true })
    await press()
    assert.deepEqual(sent, [])
    await draw({ busy: false })
    await press()
    assert.deepEqual(sent, ['Help with this page'])
    assert.equal(field.value, '')
  }))

test('site chat follows new messages until the person scrolls up, then offers a way back',
  async () => withChat(async ({ dom, draw }) => {
    const log = dom.window.document.querySelector<HTMLElement>('[role="log"]')!
    Object.defineProperties(log, { scrollHeight: { configurable: true, value: 1000 },
      clientHeight: { configurable: true, value: 200 } })
    await draw({ messages: [{ role: 'assistant', content: 'First reply.' }] })
    assert.equal(log.scrollTop, 1000)
    await act(async () => {
      log.scrollTop = 200
      log.dispatchEvent(new dom.window.Event('scroll', { bubbles: true }))
    })
    await draw({ messages: [{ role: 'assistant', content: 'First reply.' },
      { role: 'assistant', content: 'Second reply.' }] })
    assert.equal(log.scrollTop, 200, 'new replies must not take away the passage being read')
    const latest = [...dom.window.document.querySelectorAll('button')]
      .find((button) => button.textContent === 'Latest messages')!
    assert.ok(latest)
    await act(async () => latest.click())
    assert.equal(log.scrollTop, 1000)
    assert.equal(dom.window.document.body.textContent?.includes('Latest messages'), false)
  }))

test('site chat keeps review and failure feedback reachable and exposes Stop while working',
  async () => withChat(async ({ dom, draw, saved, stopped }) => {
    const candidate = 'Open Projects, then choose New project.'
    await draw({ procedureCandidate: candidate, busy: true })
    const button = (name: string) => [...dom.window.document.querySelectorAll('button')]
      .find((item) => item.textContent === name)!
    assert.equal(button('Save procedure').disabled, true)
    await act(async () => button('Stop').click())
    assert.equal(stopped(), 1)
    await draw({ busy: false })
    await act(async () => button('Save procedure').click())
    assert.deepEqual(saved, [candidate])
    await draw({ saving: true })
    assert.equal(button('Reviewing…').disabled, true)
    await draw({ saving: false, saved: 'saved' })
    assert.equal(button('Save procedure').disabled, true, 'an approved candidate must not trigger another paid review')
    await draw({ saving: false, saved: 'refused', error: 'connection' })
    assert.equal(button('Save procedure').disabled, false)
    assert.ok(dom.window.document.querySelector('[role="log"]')?.textContent?.includes('could not be saved'))
    assert.equal(dom.window.document.querySelector('[role="alert"]')?.textContent,
      'The connection was interrupted. Try sending your message again.')
  }))
