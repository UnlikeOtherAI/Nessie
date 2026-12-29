import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { JSDOM } from 'jsdom'

/**
 * Pasting into the message composer's editor (`MentionInput`, drawn by the one
 * `ChannelComposer`).
 *
 * A screenshot on the clipboard is files and no text, and is handed over to be
 * staged exactly like a picked file. A paste from an app that puts a picture
 * of its text beside the text, as Excel does with cells, stays text, because
 * text is what the person copied. Staged files are a message on
 * their own, so Enter sends them with an empty draft, and holds the draft
 * while one is still uploading rather than posting without it.
 */

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/channels/c1',
})

const React = await import('react')
const { act, createElement: h, createRef } = React
const { createRoot } = await import('react-dom/client')
const { MentionInput } = await import('../src/components/shared/MentionInput.js')
const { AuthSessionContext } = await import('../src/providers/auth-session-context.js')
const session = { token: null, me: null } as React.ContextType<typeof AuthSessionContext>
type MentionInputProps = React.ComponentProps<typeof MentionInput>
type MentionInputHandle = import('../src/components/shared/MentionInput.js').MentionInputHandle

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  Node: dom.window.Node,
  navigator: dom.window.navigator,
  window: dom.window,
}

const installDom = () => {
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const screenshot = () => new dom.window.File(['png bytes'], 'image.png', { type: 'image/png' })

const mount = async (initial: Partial<MentionInputProps> = {}) => {
  const restoreDom = installDom()
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const handle = createRef<MentionInputHandle>()
  const pasted: File[][] = []
  const submitted: string[] = []
  let props: Partial<MentionInputProps> = initial

  const render = async (over: Partial<MentionInputProps> = {}) => {
    props = { ...props, ...over }
    await act(async () => {
      const input = h(MentionInput, {
        entities: [],
        onPasteFiles: (files: File[]) => { pasted.push(files) },
        onSubmit: (text: string) => { submitted.push(text) },
        placeholder: 'Message',
        ref: handle,
        ...props,
      })
      root.render(h(AuthSessionContext.Provider, { value: session }, input))
    })
  }
  await render()

  const editor = container.querySelector('[role="textbox"]')
  assert.ok(editor instanceof dom.window.HTMLElement, 'the editor rendered')

  return {
    editor,
    suggestion: () => container.querySelector('button')?.textContent ?? '',
    close: async () => {
      await act(async () => { root.unmount() })
      container.remove()
      restoreDom()
    },
    enter: async () => {
      await act(async () => {
        editor.dispatchEvent(new dom.window.KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key: 'Enter',
        }))
      })
    },
    // What a real clipboard offers: `getData` per type, and the files. A
    // screenshot has no text; Excel offers the cells' text and a picture.
    paste: async (clipboard: { files: File[]; text: string }) => {
      const event = new dom.window.Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'clipboardData', {
        value: {
          files: clipboard.files,
          getData: (type: string) => (type === 'text/plain' ? clipboard.text : ''),
        },
      })
      await act(async () => {
        editor.dispatchEvent(event)
      })
      return event
    },
    pasted,
    render,
    submitted,
    text: () => handle.current?.getText() ?? '',
    type: async (text: string, tags?: ReturnType<MentionInputHandle['getMentionRanges']>) => {
      await act(async () => { handle.current?.setText(text, tags) })
    },
    agents: () => handle.current?.getAgentMentions() ?? [],
  }
}

test('changing drafts replaces both the text and its mention identities', async () => {
  const composer = await mount()
  const first = '30000000-0000-4000-8000-000000000007'
  const second = '30000000-0000-4000-8000-000000000008'
  const tag = { id: first, type: 'agent', text: '@Sam', start: 0, end: 4 }
  try {
    await composer.type('@Sam ať se daří', [tag])
    assert.deepEqual(composer.agents(), [{ type: 'agent', agentId: first }])
    await composer.type('Done')
    assert.equal(composer.text(), 'Done')
    assert.deepEqual(composer.agents(), [])
    await composer.type('@Sam', [{ ...tag, id: second }])
    assert.deepEqual(composer.agents(), [{ type: 'agent', agentId: second }])
    await composer.type('@Sam')
    assert.deepEqual(composer.agents(), [], 'the same words in a plain draft do not inherit a tag')
  } finally {
    await composer.close()
  }
})

test('returning to the editor keeps the next mention open beyond the old blur delay', async (t) => {
  const composer = await mount({
    entities: [{ type: 'agent', trigger: '@', id: '30000000-0000-4000-8000-000000000007', name: 'Goal helper' }],
  })
  try {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const { editor } = composer
    editor.tabIndex = 0
    await act(async () => { editor.focus() })
    await composer.paste({ files: [], text: '@Go' })
    assert.match(composer.suggestion(), /Goal helper/)
    await act(async () => { editor.blur() })
    await act(async () => { t.mock.timers.tick(100); editor.focus() })
    dom.window.getSelection()?.collapse(editor, editor.childNodes.length)
    await composer.paste({ files: [], text: 'al' })
    await act(async () => { t.mock.timers.tick(200) })
    assert.equal(composer.text(), '@Goal')
    assert.match(composer.suggestion(), /Goal helper/)
    await act(async () => { editor.blur(); t.mock.timers.tick(200) })
    assert.equal(composer.suggestion(), '', 'leaving the editor still closes the list')
  } finally {
    t.mock.timers.reset()
    await composer.close()
  }
})

test('a screenshot on the clipboard is handed over as files and types nothing', async () => {
  const composer = await mount()
  try {
    const image = screenshot()
    const event = await composer.paste({ files: [image], text: '' })
    assert.deepEqual(composer.pasted, [[image]])
    assert.equal(composer.text(), '')
    // The browser's own paste would drop an <img> into the editor.
    assert.equal(event.defaultPrevented, true)
  } finally {
    await composer.close()
  }
})

test('painting a restored draft does not overwrite the draft through the user-edit callback', async () => {
  const edited: string[] = []
  const composer = await mount({ onChange: (text) => { edited.push(text) } })
  try {
    await composer.type('saved words')
    await composer.type('')
    assert.deepEqual(edited, [], 'mount and restored-state paints are not user edits')
    await composer.paste({ files: [], text: 'new words' })
    assert.deepEqual(edited, ['new words'])
  } finally {
    await composer.close()
  }
})

test('a paste that carries text stays text, even with a picture of it beside it', async () => {
  const composer = await mount()
  try {
    await composer.paste({ files: [screenshot()], text: 'Q3 revenue 41' })
    assert.deepEqual(composer.pasted, [])
    assert.equal(composer.text(), 'Q3 revenue 41')
  } finally {
    await composer.close()
  }
})

test('an editor that takes no files types nothing for a files-only paste', async () => {
  const composer = await mount({ onPasteFiles: undefined })
  try {
    await composer.paste({ files: [screenshot()], text: '' })
    assert.equal(composer.text(), '')
  } finally {
    await composer.close()
  }
})

test('Enter sends an empty draft only while staged files are the message', async () => {
  const composer = await mount()
  try {
    await composer.enter()
    assert.deepEqual(composer.submitted, [], 'nothing to send')

    await composer.render({ canSubmitEmpty: true })
    await composer.enter()
    assert.deepEqual(composer.submitted, [''])
  } finally {
    await composer.close()
  }
})

test('Enter holds the draft while a staged file is still uploading', async () => {
  const composer = await mount({ canSubmitEmpty: true, submitDisabled: true })
  try {
    await composer.type('what is wrong here?')
    await composer.enter()
    assert.deepEqual(composer.submitted, [])
    assert.equal(composer.text(), 'what is wrong here?', 'the draft stays put')

    await composer.render({ submitDisabled: false })
    await composer.enter()
    assert.deepEqual(composer.submitted, ['what is wrong here?'])
  } finally {
    await composer.close()
  }
})

test('the one chat composer stages pasted files and holds Enter for their uploads', () => {
  const composer = readFileSync(
    fileURLToPath(new URL('../src/components/features/channels/ChannelComposer.tsx', import.meta.url)),
    'utf8',
  )
  assert.match(composer, /onPasteFiles=\{allowAttachments \? attachments\.addFiles : takeFiles\}/)
  assert.match(composer, /canSubmitEmpty=\{attachments\.attachmentIds\.length > 0\}/)
  assert.match(composer, /submitDisabled=\{[^}]*attachments\.isUploading[^}]*\}/)
})
