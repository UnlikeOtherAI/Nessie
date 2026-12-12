import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'

import { NEWSLETTER_DEFAULT_STYLE, type NewsletterEmailDocument } from '@nessie/schemas'

import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

// The newsletter designer's hook against a scripted stream (no server, no
// model): what one send carries, how the changes of one answer land on a
// canvas that takes them a moment later, and how a change the canvas refused
// is said with the next message.

const email = (): NewsletterEmailDocument => ({
  root: { props: { ...NEWSLETTER_DEFAULT_STYLE } },
  content: [{ type: 'Heading', props: { id: 'title', align: 'left', level: 'h1', text: 'October news' } }],
})

const settle = async (act: (callback: () => Promise<void>) => Promise<void>): Promise<void> => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** An answer as the route streams it: every frame in one chunk, as one network read delivers them. */
const answer = (frames: Array<[event: string, data: unknown]>): Response => new Response(
  new ReadableStream<Uint8Array>({
    start: (controller) => {
      const text = frames.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  }),
  { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
)

test('one answer\'s changes land on the canvas in order, and what it refused is said next time', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'https://app.example/' })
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
  const realFetch = globalThis.fetch
  const posted: Array<{ url: string; body: Record<string, unknown>; headers: Record<string, string> }> = []
  const answers: Response[] = []
  globalThis.fetch = (async (url: unknown, init?: { body?: string; headers?: Record<string, string> }) => {
    posted.push({ url: String(url), body: JSON.parse(init?.body ?? '{}') as Record<string, unknown>, headers: init?.headers ?? {} })
    return answers.shift() ?? answer([['done', {}]])
  }) as typeof fetch
  try {
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const { AuthSessionContext } = await import('../src/providers/auth-session-context')
    const { useNewsletterDesignerChat } = await import('../src/facades/comms-newsletter/designer')

    activateTeamContent({ apiOrigin: 'https://api.test', userId: 'user', organizationId: 'org', teamId: 'A' })

    // A canvas that shows a new email only when it next renders, as a store behind a component does.
    let shown = email()
    let waiting: NewsletterEmailDocument | null = null
    const handed: NewsletterEmailDocument[] = []
    const meta = { subject: 'New beans', previewText: '' }
    const patches: Array<{ subject?: string; previewText?: string }> = []
    const canvas = {
      getDocument: () => shown,
      applyDocument: (next: NewsletterEmailDocument) => { handed.push(next); waiting = next },
      getMeta: () => ({ ...meta }),
      applyMeta: (patch: { subject?: string; previewText?: string }) => {
        patches.push(patch)
        Object.assign(meta, patch)
      },
      pictures: [{ id: '11111111-1111-4111-8111-111111111111', name: 'roastery.jpg' }],
      language: 'cs' as const,
    }
    const render = () => { if (waiting) { shown = waiting; waiting = null } }

    let chat = null as unknown as ReturnType<typeof useNewsletterDesignerChat>
    const Probe = () => {
      chat = useNewsletterDesignerChat(canvas)
      return h('p', null, chat.messages.length)
    }
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    try {
      await act(async () => root.render(h(AuthSessionContext.Provider, { value: { token: 'session-token' } as never }, h(Probe))))
      await settle(act)
      assert.deepEqual([chat.messages, chat.input, chat.streaming, chat.error], [[], '', false, null])

      const button = { type: 'Button', props: { id: 'Button-1', align: 'center', label: 'Menu', url: 'https://acme.example/menu' } }
      answers.push(answer([
        ['tool_call.done', { id: 'a', name: 'email_update_block', args: { op: 'update', id: 'title', props: { text: 'Říjen' } } }],
        ['tool_call.done', { id: 'b', name: 'email_insert_block', args: { op: 'insert', block: button, place: { after: 'title' } } }],
        ['tool_call.done', { id: 'c', name: 'email_remove_block', args: { op: 'remove', id: 'intro' } }],
        ['tool_call.done', { id: 'd', name: 'email_set_subject', args: { op: 'meta', subject: 'Čerstvě upraženo' } }],
        ['text.delta', { content: 'Kratší nadpis a tlačítko na menu.' }],
        ['done', {}],
      ]))
      await act(async () => { chat.onSend('zkrať nadpis a přidej tlačítko na menu') })
      await settle(act)
      render()

      // The send carried the conversation, the email as the canvas held it, its two lines, the pictures and the
      // reader's language, which a design the designer uses is written in.
      assert.equal(posted.length, 1)
      assert.match(posted[0]?.url ?? '', /\/api\/v1\/comms\/newsletter\/designer\/chat$/)
      assert.equal(posted[0]?.headers['Authorization'], 'Bearer session-token')
      assert.deepEqual(posted[0]?.body, {
        messages: [{ role: 'user', content: 'zkrať nadpis a přidej tlačítko na menu' }],
        document: email(),
        subject: 'New beans',
        previewText: '',
        pictures: canvas.pictures,
        notApplied: [],
        language: 'cs',
      })
      // Both changes of the email landed, though the canvas had not shown the first when the second came.
      assert.equal(handed.length, 2)
      assert.deepEqual(shown.content.map((entry) => entry.props.id), ['title', 'Button-1'])
      assert.deepEqual(shown.content[0]?.props, { id: 'title', align: 'left', level: 'h1', text: 'Říjen' })
      assert.deepEqual(patches, [{ subject: 'Čerstvě upraženo' }])
      assert.deepEqual(chat.messages, [
        { role: 'user', content: 'zkrať nadpis a přidej tlačítko na menu' },
        { role: 'assistant', content: 'Kratší nadpis a tlačítko na menu.' },
      ])
      assert.deepEqual([chat.streaming, chat.thinking, chat.error], [false, false, null])

      // What the canvas could not take is said with the next message, once.
      await act(async () => { chat.onSend('thanks') })
      await settle(act)
      assert.deepEqual(posted[1]?.body['notApplied'], ['email_remove_block: There is no block "intro". The blocks are: title, Button-1.'])
      assert.deepEqual((posted[1]?.body['document'] as NewsletterEmailDocument).content.map((entry) => entry.props.id), ['title', 'Button-1'])
      assert.equal(posted[1]?.body['subject'], 'Čerstvě upraženo')
      await act(async () => { chat.onSend('and again') })
      await settle(act)
      assert.deepEqual(posted[2]?.body['notApplied'], [])

      // A refusal of the route is shown as its code, and the chat can be used again.
      answers.push(new Response(JSON.stringify({ error: { code: 'CREDITS_EXHAUSTED' } }), { status: 402 }))
      await act(async () => { chat.onSend('one more') })
      await settle(act)
      assert.deepEqual([chat.error, chat.streaming], [{ code: 'CREDITS_EXHAUSTED' }, false])
    } finally {
      retireTeamContent()
      await act(async () => root.unmount())
    }
  } finally {
    retireTeamContent()
    globalThis.fetch = realFetch
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
})
