import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { DndContext } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { BoardCardDisplayRecord, BoardEpicDisplayRecord, DelegatedTicketCard } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act, createElement as h, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { BoardListView } from '../src/components/features/projects/kanban/BoardListView'
import { KanbanCard } from '../src/components/features/projects/kanban/KanbanCard'
import { AuthSessionContext } from '../src/providers/auth-session-context'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const PROJECT_ID = '11111111-1111-4111-8111-111111111111'
const BOARD_ID = '22222222-2222-4222-8222-222222222222'
const COLUMN_ID = '33333333-3333-4333-8333-333333333333'
const EPIC_ID = '44444444-4444-4444-8444-444444444444'
const TASK_ID = '55555555-5555-4555-8555-555555555555'

const makeTask = (overrides: Partial<BoardCardDisplayRecord> = {}): BoardCardDisplayRecord => ({
  archivedAt: null,
  assigneeAgentId: null,
  assigneeDelegated: true,
  assigneeName: 'Alex Example',
  assigneeUserId: null,
  attachmentCount: 0,
  boardId: BOARD_ID,
  columnId: COLUMN_ID,
  commentCount: 2,
  createdAt: '2026-12-10T09:00:00.000Z',
  detail: 'Redirects fail when the session expires.',
  dueDate: null,
  evalProgress: null,
  externalLink: {
    externalKey: 'ENG-42',
    externalUrl: 'https://linear.app/example/issue/ENG-42',
    provider: 'linear',
  },
  fieldValues: {},
  id: TASK_ID,
  labels: [],
  parentTaskId: null,
  position: 0,
  priority: 'high',
  projectId: PROJECT_ID,
  purpose: null,
  sprintId: null,
  status: 'in_progress',
  title: 'Fix login redirect',
  type: { color: '#ef4444', icon: 'bug', id: randomUUID(), name: 'Bug', role: 'task' },
  updatedAt: '2026-12-10T09:00:00.000Z',
  ...overrides,
})

const makeDelegatedWork = (taskId: string): DelegatedTicketCard => ({
  owner: { name: 'Alex Example', userId: '66666666-6666-4666-8666-666666666666' },
  status: 'active',
  taskId,
})

const mount = async (ui: ReactNode) => {
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true, url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const container = dom.window.document.querySelector('main')!
  const root = createRoot(container)
  const apiClient = {
    delete: async () => ({}),
    get: async () => [],
    patch: async () => ({}),
    post: async () => ({}),
    put: async () => ({}),
  } as unknown as ApiClient
  const queryClient = new QueryClient({
    defaultOptions: { queries: { enabled: false, gcTime: Infinity, retry: false } },
  })
  await act(async () => {
    root.render(
      h(MemoryRouter, null,
        h(QueryClientProvider, { client: queryClient },
          h(AuthSessionContext.Provider, { value: { me: null, token: null } as never },
            h(ApiClientProvider, { client: apiClient }, ui)))),
    )
  })
  const close = async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    restore()
  }
  return { close, container, dom }
}

const assertNoNestedInteractive = (root: HTMLElement) => {
  for (const interactive of root.querySelectorAll<HTMLElement>('button, a[href], [role="button"]')) {
    const ancestor = interactive.parentElement?.closest('button, a[href], [role="button"]')
    assert.equal(ancestor, null, `${interactive.tagName} must not be nested inside ${ancestor?.tagName}`)
  }
}

for (const scenario of [
  { label: 'Cards view', nested: false, view: 'cards' as const },
  { label: 'Lines view', nested: false, view: 'lines' as const },
  { label: 'Nested epic child', nested: true, view: 'cards' as const },
]) {
  test(`${scenario.label}: ticket card exposes a non-nested open button with keyboard activation and sibling drag handle`, async () => {
    const opened: string[] = []
    const task = makeTask()
    const work = makeDelegatedWork(task.id)
    const mounted = await mount(
      h(DndContext, null,
        h(SortableContext, { items: [task.id], strategy: verticalListSortingStrategy },
          h(KanbanCard, {
            nested: scenario.nested,
            onOpen: (record) => opened.push(record.id),
            projectName: 'FullSend',
            showProject: false,
            task,
            view: scenario.view,
            work,
          }))),
    )
    try {
      const card = mounted.container.querySelector<HTMLElement>(`[data-kanban-card="${task.id}"]`)
      assert.ok(card, 'renders the kanban card')
      assertNoNestedInteractive(card)

      const openButton = card.querySelector<HTMLButtonElement>('button[data-kanban-card-open]')
      assert.ok(openButton, 'renders a semantic <button> to open the ticket')
      assert.equal(openButton.type, 'button')
      assert.equal(openButton.disabled, false)
      assert.ok(openButton.tabIndex >= 0, 'open button is keyboard-focusable via Tab')
      assert.equal(openButton.getAttribute('aria-label'), 'Open Fix login redirect')
      assert.equal(openButton.textContent?.trim(), 'Fix login redirect')

      const dragHandle = card.querySelector<HTMLButtonElement>('button[data-kanban-drag-handle]')
      assert.ok(dragHandle, 'keeps the sibling drag handle button')
      assert.ok(
        openButton.compareDocumentPosition(dragHandle) & mounted.dom.window.Node.DOCUMENT_POSITION_FOLLOWING,
        'open button precedes the drag handle in Tab order',
      )

      // Native <button> activation via keyboard (Enter/Space) fires click with detail === 0.
      await act(async () => {
        openButton.focus()
        openButton.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true, detail: 0 }))
      })
      assert.deepEqual(opened, [task.id], 'keyboard activation opens the ticket once')

      // Pointer click on the title button opens once (does not double-fire through card onClick).
      await act(async () => {
        card.dispatchEvent(new mounted.dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 20, clientY: 20 }))
        openButton.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true, clientX: 20, clientY: 20, detail: 1 }))
      })
      assert.deepEqual(opened, [task.id, task.id], 'clicking the open button opens the ticket once')

      // Clicking elsewhere on the card body still opens the ticket.
      await act(async () => {
        card.dispatchEvent(new mounted.dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 40, clientY: 40 }))
        card.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true, clientX: 40, clientY: 40, detail: 1 }))
      })
      assert.deepEqual(opened, [task.id, task.id, task.id], 'clicking the card body opens the ticket')

      // Dragging the pointer (> 6 px) does not open the ticket, and a subsequent keyboard activation still opens it.
      await act(async () => {
        card.dispatchEvent(new mounted.dom.window.MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 10 }))
        card.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true, clientX: 50, clientY: 10, detail: 1 }))
      })
      assert.equal(opened.length, 3, 'dragging does not open the ticket')

      await act(async () => {
        openButton.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true, detail: 0 }))
      })
      assert.equal(opened.length, 4, 'keyboard activation after a pointer drag still opens the ticket')

      // Clicking the drag handle never opens the ticket.
      await act(async () => {
        dragHandle.click()
      })
      assert.equal(opened.length, 4, 'clicking the drag handle does not open the ticket')
    } finally {
      await mounted.close()
    }
  })
}

test('List view: ticket rows expose a non-nested open button even with delegated assignee and work', async () => {
  const opened: string[] = []
  const epic: BoardEpicDisplayRecord = {
    archivedAt: null,
    columnId: COLUMN_ID,
    id: EPIC_ID,
    position: 0,
    progress: { done: 0, total: 1 },
    status: 'in_progress',
    title: 'Authentication',
    type: { color: '#6366f1', icon: 'epic', id: randomUUID(), name: 'Epic', role: 'epic' },
  }
  const task = makeTask({ parentTaskId: EPIC_ID })
  const mounted = await mount(
    h(BoardListView, {
      board: {
        columns: [{ category: 'in_progress', id: COLUMN_ID, name: 'In progress', position: 0, systemKey: 'in_progress' }],
        id: BOARD_ID,
      },
      epics: [epic],
      filterKey: null,
      onAddToEpic: () => undefined,
      onOpenTask: (record) => opened.push(record.id),
      showArchived: false,
      tasks: [task],
      ticketWork: {
        cards: [],
        delegatedCards: [makeDelegatedWork(task.id)],
        inactiveAssignments: [],
        pickups: [],
      },
    }),
  )
  try {
    const list = mounted.container.querySelector<HTMLElement>('[data-board-list]')
    assert.ok(list, 'renders the board list view')
    assertNoNestedInteractive(list)

    const rowOpen = list.querySelector<HTMLButtonElement>(`[data-board-list-item="${task.id}"] > .board-list-row > button[data-board-list-open]`)
    assert.ok(rowOpen, 'renders a semantic <button> for the ticket row')
    assert.equal(rowOpen.type, 'button')
    assert.ok(rowOpen.tabIndex >= 0)

    await act(async () => {
      rowOpen.focus()
      rowOpen.dispatchEvent(new mounted.dom.window.MouseEvent('click', { bubbles: true, detail: 0 }))
    })
    assert.deepEqual(opened, [task.id], 'keyboard activation opens the ticket from List view')

    await act(async () => {
      rowOpen.click()
    })
    assert.deepEqual(opened, [task.id, task.id], 'clicking opens the ticket from List view')
  } finally {
    await mounted.close()
  }
})
