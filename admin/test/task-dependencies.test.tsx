import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { TASK_DEPENDENCY_ERROR_CODES, type TaskDependencyTicket } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import {
  TASK_DEPENDENCY_ERROR_KEYS,
  taskDependencyRefusal,
} from '../src/components/features/projects/kanban/task-dependency-errors'
import { TaskDependenciesSection } from '../src/components/features/projects/kanban/TaskDependenciesSection'
import { findTicketByKey } from '../src/facades/tasks/dependencies'
import { ticketSearchNeedsText, ticketSearchText } from '../src/facades/tasks/epic-hooks'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

/** Ticket dependencies in the web app (docs/standards/ticket-numbers-and-dependencies.md). */

const LOCALES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const TASK = '70000000-0000-4000-8000-000000000001'
const PROJECT = '70000000-0000-4000-8000-000000000002'
const DESIGN = '70000000-0000-4000-8000-000000000003'
const RELEASE = '70000000-0000-4000-8000-000000000004'
const TYPE = '70000000-0000-4000-8000-000000000005'

test('every refusal has its sentence in every language, and a circle names the tickets it runs through', () => {
  assert.deepEqual(Object.keys(TASK_DEPENDENCY_ERROR_KEYS).sort(), [...TASK_DEPENDENCY_ERROR_CODES].sort())
  for (const locale of LOCALES) {
    const words = (JSON.parse(readFileSync(
      new URL(`../src/i18n/locales/${locale}/projects.json`, import.meta.url), 'utf8',
    )) as { taskDependencies: { refusal: Record<string, string> } }).taskDependencies.refusal
    for (const key of Object.values(TASK_DEPENDENCY_ERROR_KEYS)) {
      assert.ok(words[key.replace('taskDependencies.refusal.', '')], `${locale} words ${key}`)
    }
    assert.match(words.cyclePath ?? '', /\{\{path\}\}/, locale)
    assert.match(words.limit ?? '', /\{\{limit\}\}/, locale)
  }
})

test('a refusal is worded from its code, and anything else is left to the caller', () => {
  const t = ((key: string, options?: { path?: string; limit?: number }) =>
    `${key}|${options?.path ?? options?.limit ?? ''}`) as never
  const refused = (code: string, details?: unknown) =>
    taskDependencyRefusal(new ApiClientError('raw', code, 409, details), t)
  assert.equal(refused('DEPENDENCY_CYCLE', { path: [{ key: 'ERP-1', title: 'A' }, { key: null, title: 'B' }] }),
    'taskDependencies.refusal.cyclePath|ERP-1 → B')
  // The server withholds the path when a ticket in it is not the reader's.
  assert.equal(refused('DEPENDENCY_CYCLE'), 'taskDependencies.refusal.cycle|50')
  assert.equal(refused('DEPENDENCY_SELF'), 'taskDependencies.refusal.self|50')
  assert.equal(refused('SOMETHING_ELSE'), null)
  assert.equal(taskDependencyRefusal(new Error('offline'), t), null)
})

test('one digit is a search for that number; one letter still waits for more', () => {
  assert.equal(ticketSearchText('7'), '#7')
  assert.equal(ticketSearchText(' 42 '), '42')
  assert.equal(ticketSearchText('ERP-42'), 'ERP-42')
  assert.equal(ticketSearchText('a'), undefined)
  assert.equal(ticketSearchNeedsText({}, 'a'), true)
  assert.equal(ticketSearchNeedsText({ includeColumn: true }, ''), true)
  assert.equal(ticketSearchNeedsText({}, '7'), false)
  assert.equal(ticketSearchNeedsText({ restingBoardId: 'board' }, ''), false)
  assert.equal(ticketSearchNeedsText({ restingBoardId: 'board' }, 'a'), true)
  assert.equal(ticketSearchNeedsText({ boardId: 'board', isEpic: true }, ' a '), true)
  assert.equal(ticketSearchNeedsText({ boardId: 'board', isEpic: true }, '7'), false)
  assert.equal(ticketSearchNeedsText({ parentTaskId: 'none' }, ' '), false)
})

test('a page tool names a ticket by its whole key and never takes a near match', async () => {
  const asked: string[] = []
  const api = { get: async (path: string) => {
    asked.push(path)
    return [{ id: 'near', key: 'ERP-421' }, { id: 'exact', key: 'ERP-42' }]
  } } as unknown as ApiClient
  assert.equal((await findTicketByKey(api, 'erp-42'))?.id, 'exact')
  assert.match(asked[0] ?? '', /query=ERP-42/)
  assert.equal(await findTicketByKey(api, 'ERP-9'), null)
  assert.equal(await findTicketByKey(api, '42'), null, 'a number alone may be in several projects')
  assert.equal(asked.length, 2)
})

const ticket = (id: string, key: string, title: string, type: TaskDependencyTicket['type']) => ({
  id, key, title, type, number: Number(key.split('-')[1]), status: 'inbox', archivedAt: null,
  projectId: PROJECT, projectName: 'Home', columnName: 'Ready', columnSystemNameKey: null,
})

const mount = async (canEdit: boolean, api: Partial<ApiClient>) => {
  const dom = new JSDOM('<html><main></main></html>', { pretendToBeVisual: true, url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  const previousEvent = Object.getOwnPropertyDescriptor(globalThis, 'Event')
  const previousCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
  Object.defineProperty(globalThis, 'Event', { value: dom.window.Event, configurable: true })
  Object.defineProperty(globalThis, 'CustomEvent', { value: dom.window.CustomEvent, configurable: true })
  dom.window.localStorage.setItem('nessie.language', 'en-GB')
  await initializeLocalization()
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: Infinity } },
  })
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)) })
  await act(async () => root.render(
    <QueryClientProvider client={cache}>
      <ApiClientProvider client={api as ApiClient}>
        <I18nextProvider i18n={i18n}>
          <MemoryRouter initialEntries={[`/projects/${PROJECT}/board?task=${TASK}`]}>
            <TaskDependenciesSection
              boardId={null} canEdit={canEdit} task={{ id: TASK, projectId: PROJECT } as never}
            />
          </MemoryRouter>
        </I18nextProvider>
      </ApiClientProvider>
    </QueryClientProvider>,
  ))
  await settle()
  const close = async () => {
    await act(async () => { root.unmount() })
    cache.clear()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    if (previousEvent) Object.defineProperty(globalThis, 'Event', previousEvent)
    else Reflect.deleteProperty(globalThis, 'Event')
    if (previousCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', previousCustomEvent)
    else Reflect.deleteProperty(globalThis, 'CustomEvent')
    restore()
    dom.window.close()
  }
  return { host, settle, close }
}

const BUG = { id: TYPE, name: 'Bug', systemNameKey: null, color: '#ef4444', icon: 'bug', role: 'standard' } as const

const answer = {
  taskId: TASK,
  dependencies: [ticket(DESIGN, 'ERP-1', 'Design', BUG)],
  blocking: [ticket(RELEASE, 'ERP-9', 'Release', null)],
}

test('each dependency shows its type’s icon, title and key; a refused removal says so at its row', async () => {
  const deleted: string[] = []
  const view = await mount(true, {
    get: (async () => answer) as never,
    delete: (async (path: string) => {
      deleted.push(path)
      throw new ApiClientError('raw', 'DEPENDENCY_NOT_FOUND', 404)
    }) as never,
  })
  try {
    const row = view.host.querySelector<HTMLElement>(`[data-task-dependency="${DESIGN}"]`)
    assert.ok(row)
    assert.ok(row.querySelector('[data-type-icon="bug"]'), 'the type’s icon')
    assert.match(row.textContent ?? '', /Design/)
    assert.match(row.textContent ?? '', /ERP-1 · Ready · Bug/)
    assert.match(row.querySelector('a')?.getAttribute('href') ?? '', new RegExp(`task=${DESIGN}`))
    const blocking = view.host.querySelector('[data-task-blocking]')
    assert.ok(blocking?.querySelector('[data-type-icon="none"]'), 'no type has a plain icon, not a gap')
    assert.match(blocking?.textContent ?? '', /ERP-9/)
    await act(async () => { row.querySelector<HTMLButtonElement>('[data-task-dependency-remove]')!.click() })
    await view.settle()
    assert.deepEqual(deleted, [`/api/v1/tasks/${TASK}/dependencies/${DESIGN}`])
    assert.match(row.querySelector('[role="alert"]')?.textContent ?? '', /can’t be added|gone/)
  } finally {
    await view.close()
  }
})

test('a reader sees the lists without controls, and nothing for a ticket with neither', async () => {
  const reading = await mount(false, { get: (async () => answer) as never })
  try {
    assert.ok(reading.host.querySelector('[data-task-dependency]'))
    assert.equal(reading.host.querySelectorAll('button').length, 0)
  } finally {
    await reading.close()
  }
  const empty = await mount(false, { get: (async () => ({ taskId: TASK, dependencies: [], blocking: [] })) as never })
  try {
    assert.equal(empty.host.textContent, '')
  } finally {
    await empty.close()
  }
})
