import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { MemoryRouter } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_INSTRUCTIONS_MAX,
  AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_DESCRIPTION_MAX,
  AGENT_TODO_TEMPLATE_NAME_MAX,
  parseChannelId,
  parseRunId,
  type AgentTodoRecord,
  type AgentTodoTemplateRecord,
} from '@nessie/schemas'

import { AgentTodosSetting } from '../src/components/features/agents/page/AgentConfigFields.js'
import { TodoInstanceCard, canChangeTodo } from '../src/components/features/agents/todos/TodoInstanceCard.js'
import { proposalFor, todoCanStart, todoChannels, todoRunTarget } from '../src/components/features/agents/todos/todo-detail.js'
import { TodoTemplateCard } from '../src/components/features/agents/todos/TodoTemplateCard.js'
import { TodoItemEditor } from '../src/components/features/agents/todos/TodoItemEditor.js'
import { agentTodoKeys } from '../src/facades/agent-todos/keys.js'
import type { AgentRecord, ChannelRecord } from '../src/lib/api-client.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
// The words asserted below are the app's own, so this file loads them itself
// rather than relying on whichever file ran before it.
await initializeTestLocalization()

const renderTodosSetting = (canManageTodos: boolean): string =>
  renderToStaticMarkup(
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(ApiClientProvider, { client: {} as ApiClient },
        createElement(MemoryRouter, null, createElement(AgentTodosSetting, {
          agent,
          canManageTodos,
          readOnly: false,
        })))),
  )

test('Settings renders the persisted to-dos switch and its caveat', () => {
  const html = renderTodosSetting(true)

  assert.match(html, /role="switch"/)
  assert.match(html, /aria-label="Enable to-dos for this agent"/)
  assert.match(html, /Checklists this agent can work through\./)
  assert.match(html, /Everyone who can see the agent can read their steps, so keep secrets out\./)
})

test('a member sees the to-dos switch but cannot change it', () => {
  const html = renderTodosSetting(false)

  assert.match(html, /aria-label="Enable to-dos for this agent"[^>]*disabled=""/)
  assert.match(html, /Only an organisation owner or admin can turn to-dos on or off\./)
})

test('the shared editor takes every persisted bound from the schema', () => {
  const html = renderToStaticMarkup(
    createElement(TodoItemEditor, {
      onCancel: () => undefined,
      onSaveTodo: async () => undefined,
      onSaveTemplate: async () => undefined,
      open: true,
      saving: false,
      templateMode: true,
    }),
  )

  assert.match(html, new RegExp(`1 / ${AGENT_TODO_MAX_STEPS} steps`))
  assert.match(html, new RegExp(`maxLength="${AGENT_TODO_TEMPLATE_NAME_MAX}"`))
  assert.match(html, new RegExp(`maxLength="${AGENT_TODO_TEMPLATE_DESCRIPTION_MAX}"`))
  assert.match(html, new RegExp(`maxLength="${AGENT_TODO_STEP_TITLE_MAX}"`))
  assert.match(html, new RegExp(`maxLength="${AGENT_TODO_STEP_INSTRUCTIONS_MAX}"`))
})

test('to-do cache keys remain nested under the agent family', () => {
  assert.deepEqual(agentTodoKeys.instances('agent-1'), ['agents', 'agent-1', 'todos'])
  assert.deepEqual(
    agentTodoKeys.templates('agent-1', true),
    ['agents', 'agent-1', 'todo-templates', true],
  )
  assert.deepEqual(agentTodoKeys.all, ['agents'])
})

const organizationId = '00000000-0000-4000-8000-000000000101'
const agentId = '00000000-0000-4000-8000-000000000102'
const templateId = '00000000-0000-4000-8000-000000000103'
const todoId = '00000000-0000-4000-8000-000000000104'
const stepId = '00000000-0000-4000-8000-000000000105'
const creatorId = '00000000-0000-4000-8000-000000000106'
const stewardId = '00000000-0000-4000-8000-000000000107'
const unrelatedUserId = '00000000-0000-4000-8000-000000000108'
const timestamp = '2026-08-31T12:00:00.000Z'

const agent: AgentRecord = {
  channelIds: [],
  createdAt: timestamp,
  id: agentId,
  lastActivityAt: timestamp,
  name: 'Checklist agent',
  ownerUserId: stewardId,
  role: 'assistant',
  status: 'idle',
  todosEnabled: true,
  updatedAt: timestamp,
}

const template: AgentTodoTemplateRecord = {
  agentId,
  authorType: 'user',
  createdAt: timestamp,
  createdByUserId: creatorId,
  description: 'Release work in order.',
  id: templateId,
  name: 'Release checklist',
  organizationId,
  proposedByRunId: null,
  status: 'active',
  steps: [{ instructions: 'Verify the release.', key: 'verify-release', title: 'Verify release' }],
  updatedAt: timestamp,
  version: 1,
  visibility: 'team',
}

const todo: AgentTodoRecord = {
  activeRunId: null,
  agentId,
  completedAt: null,
  createdAt: timestamp,
  createdByUserId: creatorId,
  id: todoId,
  organizationId,
  status: 'open',
  steps: [{
    completedAt: null,
    id: stepId,
    instructions: 'Verify the release.',
    key: 'verify-release',
    note: null,
    sequence: 0,
    status: 'pending',
    title: 'Verify release',
    todoId,
    updatedByActorId: null,
    updatedByActorType: null,
  }],
  templateId,
  templateVersion: 1,
  threadId: null,
  title: 'Release checklist',
  triggerId: null,
  updatedAt: timestamp,
  visibility: 'team',
}

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/admin/agents',
})
const { createRoot } = await import('react-dom/client')

const domGlobals = {
  document: dom.window.document,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
  MouseEvent: dom.window.MouseEvent,
  navigator: dom.window.navigator,
  window: dom.window,
}

const mount = async (element: React.ReactElement) => {
  const previousGlobals = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(domGlobals)) {
    previousGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await React.act(async () => {
    root.render(element)
  })

  return {
    container,
    button: (label: string): HTMLElement => {
      const button = [...container.querySelectorAll('button')].find(
        (candidate) => candidate.textContent?.trim() === label,
      )
      assert.ok(button, `expected ${label} button to render`)
      return button as HTMLElement
    },
    click: async (button: HTMLElement) => {
      await React.act(async () => {
        button.dispatchEvent(
          new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }),
        )
      })
    },
    unmount: async () => {
      await React.act(async () => {
        root.unmount()
      })
      container.remove()
      for (const [key, descriptor] of previousGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}

test('typing a new step title keeps that step input mounted and focused', async () => {
  const editor = await mount(
    createElement(TodoItemEditor, {
      onCancel: () => undefined,
      onSaveTodo: async () => undefined,
      onSaveTemplate: async () => undefined,
      open: true,
      saving: false,
      templateMode: true,
    }),
  )

  try {
    const dialog = editor.container.ownerDocument.querySelector('.admin-overlay-root')
    assert.ok(dialog, 'expected the shared dialog portal host')
    const title = dialog.querySelector('input[maxlength="200"]')
    assert.ok(title instanceof dom.window.HTMLInputElement, 'expected the first step title input')
    // React's legacy input-event fallback probes this IE-only method in JSDOM.
    const legacyInput = title as HTMLInputElement & { attachEvent?: () => void }
    legacyInput.attachEvent = () => undefined
    title.focus()

    const setValue = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      'value',
    )?.set
    assert.ok(setValue, 'expected the native input value setter')
    await React.act(async () => {
      setValue.call(title, 'Verify the business and venue')
      title.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })

    const titleAfterTyping = dialog.querySelector('input[maxlength="200"]')
    assert.equal(titleAfterTyping, title, 'title edits must not replace the step row')
    assert.equal(dom.window.document.activeElement, title, 'typing must retain focus in the title input')
    assert.equal(title.value, 'Verify the business and venue')
  } finally {
    await editor.unmount()
  }
})

test('template cards let owners edit and archive but refuse the same buttons to members', async () => {
  const ownerActions: string[] = []
  const owner = await mount(
    createElement(TodoTemplateCard, {
      canManageTemplates: true, canSchedule: false, agent, channels: [],
      onArchive: () => ownerActions.push('archive'),
      onEdit: () => ownerActions.push('edit'),
      onRefuseOwnerAction: () => ownerActions.push('refusal'),
      template,
    }),
  )

  try {
    await owner.click(owner.button('Edit'))
    await owner.click(owner.button('Archive'))
    assert.deepEqual(ownerActions, ['edit', 'archive'])
  } finally {
    await owner.unmount()
  }

  const memberActions: string[] = []
  const member = await mount(
    createElement(TodoTemplateCard, {
      canManageTemplates: false, canSchedule: false, agent, channels: [],
      onArchive: () => memberActions.push('archive'),
      onEdit: () => memberActions.push('edit'),
      onRefuseOwnerAction: () => memberActions.push('refusal'),
      template,
    }),
  )

  try {
    await member.click(member.button('Edit'))
    await member.click(member.button('Archive'))
    assert.deepEqual(memberActions, ['refusal', 'refusal'])
  } finally {
    await member.unmount()
  }
})

test('Run now uses an eligible linked room, a sole choice or an explicit selection', () => {
  const a = { id: 'shared' }
  const b = { id: 'direct' }
  for (const rooms of [[a, b], [b, a]]) {
    assert.equal(todoRunTarget(rooms, '', b.id), b)
    assert.equal(todoRunTarget(rooms, a.id, b.id), a)
    assert.equal(todoRunTarget(rooms, '', 'unavailable'), undefined)
    assert.equal(todoRunTarget(rooms, ''), undefined)
  }
  assert.equal(todoRunTarget([b], ''), b)
  assert.equal(todoRunTarget([b], a.id), undefined)
  assert.equal(todoRunTarget([], ''), undefined)
})

test('Run now requires membership in a bound channel and preserves the separate schedule rules', () => {
  const unjoined = {
    id: parseChannelId('10000000-0000-4000-8000-000000000001'), type: 'standard', visibility: 'public', viewerIsMember: false,
  } as ChannelRecord
  const joined = { ...unjoined, id: parseChannelId('10000000-0000-4000-8000-000000000002'), viewerIsMember: true }
  const unbound = { ...joined, id: parseChannelId('10000000-0000-4000-8000-000000000003') }
  const home: ChannelRecord = {
    ...joined, id: parseChannelId('10000000-0000-4000-8000-000000000004'), type: 'dm', visibility: 'private',
  }
  const shared = { ...agent, channelIds: [unjoined.id, joined.id, home.id] }
  const rooms = [unjoined, unbound, joined, home]
  const choices = todoChannels(shared, rooms, 'team')
  assert.deepEqual(choices.scheduleChannels, [unjoined, joined, home])
  assert.deepEqual(choices.runnableChannels, [joined, home])
  assert.deepEqual(todoChannels(shared, rooms, 'private').runnableChannels, [home])
  assert.deepEqual(todoChannels(shared, [unbound, unjoined], 'team').runnableChannels, [])
  assert.equal(todoCanStart(todo), true)
  assert.equal(todoCanStart({ status: 'running', activeRunId: null }), true)
  assert.equal(todoCanStart({ status: 'running', activeRunId: parseRunId('20000000-0000-4000-8000-000000000001') }), false)
  assert.equal(todoCanStart({ status: 'cancelled', activeRunId: null }), false)
  assert.equal(todoCanStart({ status: 'completed', activeRunId: null }), false)
})

test('to-do cards render sane step copy and only expose changes to entitled people', () => {
  // The card links to the to-do's conversation, which it reads for itself; this
  // to-do has none, so nothing is fetched and the providers only have to exist.
  const renderTodoCard = (currentUserId: string, isOrganizationAdmin: boolean): string =>
    renderToStaticMarkup(
      createElement(QueryClientProvider, { client: new QueryClient() },
        createElement(ApiClientProvider, { client: {} as ApiClient },
          createElement(MemoryRouter, null, createElement(TodoInstanceCard, {
            agent,
            currentUserId,
            isOrganizationAdmin,
            onCancel: () => undefined,
            onRun: () => undefined,
            onUpdateStep: () => undefined,
            todo,
          })))),
    )

  assert.equal(canChangeTodo(todo, agent, creatorId, false), true)
  assert.equal(canChangeTodo(todo, agent, stewardId, false), true)
  assert.equal(canChangeTodo(todo, agent, unrelatedUserId, true), true)
  assert.equal(canChangeTodo(todo, agent, unrelatedUserId, false), false)
  const privateAgent: AgentRecord = { ...agent, agentKind: 'personal_assistant' }
  assert.equal(canChangeTodo(todo, privateAgent, unrelatedUserId, false), true)
  assert.equal(canChangeTodo(todo, privateAgent, undefined, false), false)

  for (const markup of [
    renderTodoCard(creatorId, false),
    renderTodoCard(stewardId, false),
    renderTodoCard(unrelatedUserId, true),
  ]) {
    assert.match(markup, /Cancel to-do/)
    // An entitled viewer gets a real status control offering every status. The
    // control is a select rather than a row of buttons, so assert the
    // capability (a labelled picker carrying the statuses), not the element.
    assert.match(markup, /<select[^>]*aria-label="Status for step 1/)
    assert.match(markup, /<option value="completed">Completed<\/option>/)
  }

  const unrelated = renderTodoCard(unrelatedUserId, false)
  assert.match(unrelated, /not changed yet/)
  // The copy bug this file was written for: a step nobody has touched must
  // never render the fallback word inside the "Last changed by" sentence.
  assert.doesNotMatch(unrelated, /Last changed by not yet changed/)
  assert.doesNotMatch(unrelated, /Cancel to-do/)
  // A viewer who may not change the to-do gets no status control at all.
  assert.doesNotMatch(unrelated, /<select/)
})

/**
 * The tab shows what a proposal's state is; it no longer offers the decision.
 * An approval is answered on its card, in the conversation the agent proposed
 * it in, and the same question in two places is two places to keep in step.
 */
test('agent proposals show their review state and never a second decision', () => {
  const proposal = {
    action: 'agent.todo_template.publish',
    agentId,
    organizationId, teamId: null, projectId: null, taskId: null, channelId: null, runId: null,
    agentAccessCredentialId: null, requiredApproverRole: 'admin', toolName: null,
    context: { templateId, version: 1 },
    createdAt: timestamp,
    expiresAt: timestamp,
    id: '00000000-0000-4000-8000-000000000109',
    reason: 'Agent-proposed to-do template: Release checklist',
    requesterId: agentId,
    resolution: null,
    resolutionNote: null,
    resolverId: null,
    resolvedAt: null,
    updatedAt: timestamp,
    status: 'pending',
  }
  const proposedTemplate = { ...template, authorType: 'agent' as const, status: 'draft' as const }
  assert.equal(proposalFor([proposal], proposedTemplate), proposal)
  assert.equal(proposalFor([{ ...proposal, agentId: null }], proposedTemplate), undefined)
  assert.equal(proposalFor([proposal], { ...proposedTemplate, version: 2 }), undefined)
  assert.equal(proposalFor([proposal], { ...proposedTemplate, status: 'archived' }), undefined)
  assert.equal(proposalFor([proposal], { ...proposedTemplate, authorType: 'user' }), undefined)
  const rejected = { ...proposal, status: 'rejected' }
  assert.equal(proposalFor([rejected], proposedTemplate), rejected)
  assert.equal(proposalFor([rejected], { ...proposedTemplate, status: 'active' }), undefined)
  const owner = renderToStaticMarkup(createElement(TodoTemplateCard, {
    canManageTemplates: true, canSchedule: false, agent, channels: [],
    onArchive: () => undefined,
    onEdit: () => undefined,
    onRefuseOwnerAction: () => undefined,
    proposal,
    template: proposedTemplate,
  }))
  assert.match(owner, /proposed by the agent/)
  assert.match(owner, /awaiting approval/)
  assert.doesNotMatch(owner, />Approve<\/button>/)
  assert.doesNotMatch(owner, />Reject<\/button>/)

  const member = renderToStaticMarkup(createElement(TodoTemplateCard, {
    canManageTemplates: false, canSchedule: false, agent, channels: [],
    onArchive: () => undefined,
    onEdit: () => undefined,
    onRefuseOwnerAction: () => undefined,
    proposal,
    template: proposedTemplate,
  }))
  assert.match(member, /proposed by the agent/)
  assert.match(member, /awaiting approval/)
  assert.doesNotMatch(member, />Approve<\/button>/)
  assert.doesNotMatch(member, />Reject<\/button>/)
})
