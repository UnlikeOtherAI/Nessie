import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { TaskLabelsField } from '../src/components/features/projects/kanban/TaskLabelsField.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const projectId = '90000000-0000-4000-8000-000000000011'
const boardId = '90000000-0000-4000-8000-000000000012'
const createdLabelId = '90000000-0000-4000-8000-000000000013'

test('pressing Enter in TaskLabelsField creates and selects the label without submitting or bubbling to the form', async (t) => {
  const dom = new JSDOM('<html><main></main></html>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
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
  const api = {
    get: async (path: string) => {
      reads.push(path)
      await ready
      return { labels: [{ id: 'existing', name: 'QA checkout milestone', color: '#3b82f6', external: false }] }
    },
    post: async (path: string, body: unknown) => {
      posts.push({ body, path })
      return {
        boardId,
        color: '#3b82f6',
        external: false,
        id: createdLabelId,
        name: (body as { name: string }).name,
        taskCount: 0,
      }
    },
  } as unknown as ApiClient

  let submitCount = 0
  let bubbledEnterCount = 0
  let selectedIds: string[] = []

  const Harness = () => {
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
        <TaskLabelsField
          boardId={boardId}
          onChange={(next) => {
            selectedIds = next
            setValue(next)
          }}
          projectId={projectId}
          value={value}
        />
      </form>
    )
  }

  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <ApiClientProvider client={api}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter>
            <Harness />
          </MemoryRouter>
        </I18nextProvider>
      </ApiClientProvider>
    </QueryClientProvider>,
  ))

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
  await act(async () => {
    input.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true }))
  })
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
})
