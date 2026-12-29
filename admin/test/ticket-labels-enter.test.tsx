import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act, useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { TaskLabelsField } from '../src/components/features/projects/kanban/TaskLabelsField.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const projectId = '90000000-0000-4000-8000-000000000011'
const boardId = '90000000-0000-4000-8000-000000000012'
const createdLabelId = '90000000-0000-4000-8000-000000000013'

test('pressing Enter in TaskLabelsField creates and selects the label without submitting or bubbling to the form', async (t) => {
  const dom = new JSDOM('<html><main></main></html>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  // Detect support for native input events in the same document that receives them.
  const { createRoot } = await import('react-dom/client')
  dom.window.localStorage.setItem('nessie.language', 'en-GB')
  await initializeLocalization()
  activateTeamContent({
    apiOrigin: 'https://nessie.test',
    organizationId: 'org-1',
    teamId: 'team-1',
    userId: 'user-1',
  })
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({
    defaultOptions: {
      mutations: { gcTime: Infinity },
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    },
  })
  t.after(async () => {
    await act(async () => {
      root.unmount()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    cache.clear()
    retireTeamContent()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  })

  const posts: Array<{ body: unknown; path: string }> = []
  const reads: string[] = []
  let finishRead!: () => void
  const ready = new Promise<void>(resolve => { finishRead = resolve })
  let finishCreate!: () => void
  const held = new Promise<void>(resolve => { finishCreate = resolve })
  const delayedId = '90000000-0000-4000-8000-000000000014'
  const nextBoard = '90000000-0000-4000-8000-000000000015'
  const saved: { id: string; name: string; color: string; external: boolean }[] = []
  const api = {
    get: async (path: string) => {
      reads.push(path)
      await ready
      if (path.endsWith(`/${nextBoard}/labels`)) return { labels: [] }
      return { labels: [{ id: 'existing', name: 'QA checkout milestone', color: '#3b82f6', external: false }, ...saved] }
    },
    post: async (path: string, body: unknown) => {
      posts.push({ body, path })
      const name = (body as { name: string }).name
      if (name === 'Delayed') await held
      const made = {
        boardId, projectId,
        color: '#3b82f6',
        external: false,
        id: name === 'Delayed' ? delayedId : createdLabelId, name,
        taskCount: 0,
      }
      saved.push(made)
      return made
    },
  } as unknown as ApiClient

  let submitCount = 0
  let bubbledEnterCount = 0
  let selectedIds: string[] = []

  const Harness = ({ board }: { board: string }) => {
    const [value, setValue] = useState<string[]>([])
    return (
      <form
        onKeyDown={(event) => {
          if (event.key === 'Enter') bubbledEnterCount += 1
        }}
        onSubmit={(event) => {
          event.preventDefault()
          submitCount += 1
        }}
      >
        <input aria-label="Title" />
        <TaskLabelsField
          boardId={board}
          onChange={(next) => {
            selectedIds = next
            setValue(next)
          }}
          projectId={projectId}
          value={board === boardId ? value : []}
        />
      </form>
    )
  }

  const render = (board: string) => root.render(
    <QueryClientProvider client={cache}>
      <ApiClientProvider client={api}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter>
            <Harness board={board} />
          </MemoryRouter>
        </I18nextProvider>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
  await act(async () => render(boardId))

  const input = host.querySelector<HTMLInputElement>('input[role="combobox"]')
  assert.ok(input, 'Labels combobox renders')

  const valueSetter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
  assert.ok(valueSetter)
  // Autofill can deliver input without a preceding focus event. The list
  // opens immediately, but Enter must wait for the board's actual labels.
  assert.deepEqual(reads, [])
  await act(async () => {
    valueSetter.call(input, 'Mile')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.deepEqual(reads, [`/api/v1/tasks/projects/${projectId}/boards/${boardId}/labels`])
  const options = () => Array.from(dom.window.document.querySelectorAll('[role="option"]'), row => row.textContent)
  assert.deepEqual(options(), [])
  await act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }))
  })
  assert.equal(posts.length, 0)
  await act(async () => {
    finishRead()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.equal(options()[0]?.trim(), 'QA checkout milestone')
  const firstOption = () => dom.window.document.querySelector<HTMLElement>('[role="option"]')!
  assert.notEqual(dom.window.document.activeElement, input)
  await act(async () => { firstOption().click() })
  assert.equal(dom.window.document.activeElement, input, 'an explicit pick after autofill focuses the combobox')
  assert.deepEqual(selectedIds, ['existing'])
  assert.equal(input.getAttribute('aria-expanded'), 'true', 'a portalled option is inside the picker')
  const title = host.querySelector<HTMLInputElement>('input[aria-label="Title"]')!
  let activated = false
  title.addEventListener('click', () => { activated = true }, { once: true })
  await act(async () => { title.click() })
  assert.ok(activated, 'a direct activation still reaches the outside field')
  assert.equal(input.getAttribute('aria-expanded'), 'false', 'activation without a press or focus change closes Labels')
  assert.deepEqual(selectedIds, ['existing'])
  await act(async () => { input.click() })
  assert.equal(input.getAttribute('aria-expanded'), 'true')
  assert.equal(firstOption().getAttribute('aria-selected'), 'true')
  await act(async () => { firstOption().click() })
  assert.deepEqual(selectedIds, [])
  await act(async () => {
    valueSetter.call(input, 'qa-h2')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })

  const enterEvent = new dom.window.KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key: 'Enter',
  })
  await act(async () => {
    input.dispatchEvent(enterEvent)
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

  assert.equal(enterEvent.defaultPrevented, true, 'Enter prevents default form submission')
  assert.equal(submitCount, 0, 'enclosing form does not submit')
  assert.equal(bubbledEnterCount, 0, 'Enter does not bubble to parent form handlers')
  assert.equal(posts.length, 1, 'label creation request fires once')
  assert.equal(posts[0]?.path, `/api/v1/tasks/projects/${projectId}/boards/${boardId}/labels`)
  assert.equal((posts[0]?.body as { name: string }).name, 'qa-h2')
  assert.deepEqual(selectedIds, [createdLabelId], 'created label is added to the task')
  assert.match(host.textContent ?? '', /qa-h2/, 'created label pill renders immediately')

  const manage = dom.window.document.querySelector<HTMLAnchorElement>('.admin-token-input-footer a')
  assert.ok(manage)
  const leave = (from: Element, to: Element) =>
    from.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: to }))
  await act(async () => { leave(input, manage) })
  assert.equal(input.getAttribute('aria-expanded'), 'true', 'the portalled management link stays usable')
  await act(async () => { leave(manage, host) })
  assert.equal(input.getAttribute('aria-expanded'), 'false', 'leaving the picker uncovers the form')
  assert.deepEqual(selectedIds, [createdLabelId])

  await act(async () => {
    valueSetter.call(input, 'Delayed')
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await act(async () => {
    input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' }))
  })
  assert.equal(posts.length, 2)
  await act(async () => render(nextBoard))
  selectedIds = []
  await act(async () => {
    finishCreate()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  assert.deepEqual(selectedIds, [], 'the old picker cannot select its late result on another board')
  const cached = (board: string) => cache.getQueryData<{ labels: { id: string }[] }>(
    projectKeys.boardLabels(projectId, board),
  )?.labels
  assert.ok(cached(boardId)?.some(label => label.id === delayedId), 'the original board receives the label')
  assert.deepEqual(cached(nextBoard), [], 'the other board remains unchanged')
})
