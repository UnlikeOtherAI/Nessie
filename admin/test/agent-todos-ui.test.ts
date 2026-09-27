import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { MemoryRouter } from 'react-router-dom'
import { I18nextProvider } from 'react-i18next'
import {
  AGENT_TODO_MAX_STEPS,
  AGENT_TODO_STEP_INSTRUCTIONS_MAX,
  AGENT_TODO_STEP_TITLE_MAX,
  AGENT_TODO_TEMPLATE_DESCRIPTION_MAX,
  AGENT_TODO_TEMPLATE_NAME_MAX,
  type AgentTodoRecord,
  type AgentTodoTemplateRecord,
} from '@nessie/schemas'

import { AgentDesignerForm } from '../src/components/features/agents/designer/AgentDesignerForm.js'
import { TodoInstanceCard, canChangeTodo } from '../src/components/features/agents/todos/TodoInstanceCard.js'
import { TodoTemplateCard } from '../src/components/features/agents/todos/TodoTemplateCard.js'
import { TodoTemplateEditor } from '../src/components/features/agents/todos/TodoTemplateEditor.js'
import { emptyRunLimitsForm } from '../src/facades/designer/run-limits.js'
import type {
  AgentDesignerActions,
  AgentFormState,
} from '../src/facades/designer/types.js'
import { agentTodoKeys } from '../src/facades/agent-todos/keys.js'
import type { AgentRecord } from '../src/lib/api-client.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
const testI18n = i18n.cloneInstance({ lng: 'en-US' })
await testI18n.changeLanguage('en-US')

const withLocalization = (element: React.ReactElement) =>
  createElement(I18nextProvider, { i18n: testI18n }, element)

test('scheduled to-do names use Czech one, few and other hour forms', async () => {
  await testI18n.changeLanguage('cs')
  assert.equal(testI18n.t('todos.scheduledTriggerName', { ns: 'agents', count: 1 }),
    'Opakovat úkol každou 1 hodinu')
  assert.equal(testI18n.t('todos.scheduledTriggerName', { ns: 'agents', count: 2 }),
    'Opakovat úkol každé 2 hodiny')
  assert.equal(testI18n.t('todos.scheduledTriggerName', { ns: 'agents', count: 5 }),
    'Opakovat úkol každých 5 hodin')
  await testI18n.changeLanguage('en-US')
})

const actions: AgentDesignerActions = {
  applyToolCall: () => undefined,
  dispatch: () => undefined,
  setEffort: () => undefined,
  setModelSelection: () => undefined,
  setName: () => undefined,
  setRole: () => undefined,
  setRunLimit: () => undefined,
  setSpeakingStyle: () => undefined,
  setSystemPrompt: () => undefined,
  setTodosEnabled: () => undefined,
  setVoiceName: () => undefined,
  toggleTool: () => undefined,
}

const state: AgentFormState = {
  effort: 'medium',
  model: '',
  name: 'Checklist agent',
  provider: '',
  role: 'assistant',
  runLimits: emptyRunLimitsForm,
  speakingStyle: '',
  streamingField: null,
  systemPrompt: '',
  todosEnabled: false,
  tools: {},
  voiceName: '',
}

test('the Designer renders the persisted to-dos switch and visibility caveat', () => {
  const html = renderToStaticMarkup(
    withLocalization(createElement(MemoryRouter, null, createElement(AgentDesignerForm, {
      actions,
      canManageExplicitTools: true,
      canManageTodos: true,
      modelOptions: [],
      modelsLoading: false,
      onSectionChange: () => undefined,
      section: 'todos',
      showTools: false,
      state,
      toolGroups: [],
      toolsLoading: false,
    }))),
  )

  assert.match(html, /role="switch"/)
  assert.match(html, /aria-label="Enable to-dos for this agent"/)
  assert.match(html, /Give this agent reusable checklists it can work through\./)
  assert.match(html, /Do not put secrets in them\./)
})

test('a member sees the to-dos switch but cannot change it', () => {
  const html = renderToStaticMarkup(
    withLocalization(createElement(MemoryRouter, null, createElement(AgentDesignerForm, {
      actions,
      canManageExplicitTools: false,
      canManageTodos: false,
      modelOptions: [],
      modelsLoading: false,
      onSectionChange: () => undefined,
      section: 'todos',
      showTools: false,
      state,
      toolGroups: [],
      toolsLoading: false,
    }))),
  )

  assert.match(html, /aria-label="Enable to-dos for this agent"[^>]*disabled=""/)
  assert.match(html, /Only organization owners can enable or disable to-dos\./)
})

test('the template editor takes every persisted bound from the shared schema', () => {
  const html = renderToStaticMarkup(
    withLocalization(createElement(TodoTemplateEditor, {
      onCancel: () => undefined,
      onSave: async () => undefined,
      saving: false,
    })),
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
    root.render(withLocalization(element))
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
    createElement(TodoTemplateEditor, {
      onCancel: () => undefined,
      onSave: async () => undefined,
      saving: false,
    }),
  )

  try {
    const title = editor.container.querySelector('input[maxlength="200"]')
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

    const titleAfterTyping = editor.container.querySelector('input[maxlength="200"]')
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
      isOwner: true,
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
      isOwner: false,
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

test('to-do cards render sane step copy and only expose changes to entitled people', () => {
  const renderTodoCard = (currentUserId: string, isOwner: boolean): string =>
    renderToStaticMarkup(withLocalization(
      createElement(TodoInstanceCard, {
        agent,
        currentUserId,
        isOwner,
        onCancel: () => undefined,
        onRun: () => undefined,
        onUpdateStep: () => undefined,
        todo,
      }),
    ))

  assert.equal(canChangeTodo(todo, agent, creatorId, false), true)
  assert.equal(canChangeTodo(todo, agent, stewardId, false), true)
  assert.equal(canChangeTodo(todo, agent, unrelatedUserId, true), true)
  assert.equal(canChangeTodo(todo, agent, unrelatedUserId, false), false)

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
    context: { templateId, version: 1 },
    createdAt: timestamp,
    expiresAt: timestamp,
    id: '00000000-0000-4000-8000-000000000109',
    reason: 'Agent-proposed to-do template: Release checklist',
    requesterId: agentId,
    resolution: null,
    resolutionNote: null,
    resolverId: null,
    status: 'pending',
  }
  const proposedTemplate = { ...template, authorType: 'agent' as const, status: 'draft' as const }
  const owner = renderToStaticMarkup(withLocalization(createElement(TodoTemplateCard, {
    isOwner: true,
    onArchive: () => undefined,
    onEdit: () => undefined,
    onRefuseOwnerAction: () => undefined,
    proposal,
    template: proposedTemplate,
  })))
  assert.match(owner, /proposed by the agent/)
  assert.match(owner, /awaiting approval/)
  assert.doesNotMatch(owner, />Approve<\/button>/)
  assert.doesNotMatch(owner, />Reject<\/button>/)

  const member = renderToStaticMarkup(withLocalization(createElement(TodoTemplateCard, {
    isOwner: false,
    onArchive: () => undefined,
    onEdit: () => undefined,
    onRefuseOwnerAction: () => undefined,
    proposal,
    template: proposedTemplate,
  })))
  assert.match(member, /proposed by the agent/)
  assert.match(member, /awaiting approval/)
  assert.doesNotMatch(member, />Approve<\/button>/)
  assert.doesNotMatch(member, />Reject<\/button>/)
})
