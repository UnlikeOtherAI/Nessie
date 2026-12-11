import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { TaskLabelsField } from '../src/components/features/projects/kanban/TaskLabelsField.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const projectId = '90000000-0000-4000-8000-000000000001'
const boardId = '90000000-0000-4000-8000-000000000002'
const labelId = '90000000-0000-4000-8000-000000000003'
const otherLabelId = '90000000-0000-4000-8000-000000000004'

test('the board\'s label list is read when the Labels field is entered, not when the dialog opens', async (t) => {
  const dom = new JSDOM('<html><main></main></html>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity, gcTime: Infinity } },
  })
  t.after(async () => {
    await act(async () => {
      root.unmount()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    cache.clear()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  })
  const reads: string[] = []
  const api = {
    get: async (path: string) => {
      reads.push(path)
      return { labels: [
        { id: labelId, name: 'Billing', color: '#3b82f6', external: false, taskCount: 1 },
        { id: otherLabelId, name: 'Urgent', color: '#ef4444', external: false, taskCount: 0 },
      ] }
    },
  } as unknown as ApiClient
  await act(async () => root.render(
    <QueryClientProvider client={cache}><ApiClientProvider client={api}><MemoryRouter>
      <TaskLabelsField
        boardId={boardId}
        onChange={() => undefined}
        projectId={projectId}
        taskLabels={[{ id: labelId, name: 'Billing', color: '#3b82f6', external: false }]}
        value={[labelId]}
      />
    </MemoryRouter></ApiClientProvider></QueryClientProvider>,
  ))

  // Opened for reading: the ticket's own label is already named, and nothing was asked of the server.
  assert.deepEqual(reads, [])
  assert.match(host.textContent ?? '', /Billing/)
  const input = host.querySelector('input')
  assert.ok(input, 'the field offers its input')
  assert.equal(input.disabled, false, 'the field is usable before its list has been read')

  // Entered: the list is read once, and the other label is on offer.
  await act(async () => { input.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true })) })
  await act(async () => { await Promise.resolve() })
  assert.deepEqual(reads, [`/api/projects/${projectId}/boards/${boardId}/labels`])

  // Entering it again does not read it again.
  await act(async () => { input.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true })) })
  assert.equal(reads.length, 1)
})
