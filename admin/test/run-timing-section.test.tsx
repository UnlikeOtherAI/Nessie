import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'

import i18n from '../src/i18n/i18n.js'
import { RunTimingSection } from '../src/components/features/usage/RunTimingSection.js'
import { usageKeys } from '../src/facades/usage/keys.js'
import type { RunTimingRow } from '../src/facades/usage/types.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

/**
 * The Run details Timing section: where a run's time went, in plain words, for
 * a platform operator only — the same gate its read has.
 */

const RUN_ID = '00000000-0000-4000-8000-0000000003a1'
const apiClient = {
  delete: async () => ({}), get: async () => null, patch: async () => ({}), post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

const row = (stages: RunTimingRow['stages']): RunTimingRow => ({
  runId: RUN_ID, taskId: 'task-1', outcome: 'completed', queueWaitMs: 1200, totalMs: 37_500, inferenceMs: 23_900,
  inferenceCount: 2, toolMs: 0, toolCount: 0, stages, recordedAt: '2026-10-11T19:49:41.300Z',
})

const greeting: RunTimingRow['stages'] = {
  version: 1, triggerMessageAt: '2026-10-11T19:49:00.000Z', decideClaimedMs: 1000, decidedMs: 2550,
  runCreatedMs: 2600, runClaimedMs: 3800, setupDoneMs: 9900,
  attempts: [
    { purpose: 'main', lane: 'local', dispatchedMs: 11_200, acceptedMs: 14_000, resultMs: 31_800,
      promptTokensByAdapter: { conversation: 6000, prompt_system: 6216 } },
    { purpose: 'follow_up_review', lane: 'local', dispatchedMs: 33_300, acceptedMs: 34_200, resultMs: 40_400 },
  ],
  deliveredMs: 41_300,
}

const render = (superAdmin: boolean, data: RunTimingRow | null): Document => {
  const client = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
  })
  client.setQueryData(usageKeys.runTiming(RUN_ID), data)
  const session = { me: { user: { roleIds: [], superAdmin } } } as unknown as AuthSessionContextValue
  try {
    const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(AuthSessionContext.Provider, { value: session },
          createElement(ApiClientProvider, { client: apiClient },
            createElement(RunTimingSection, { runId: RUN_ID }))))))
    return new JSDOM(`<body>${html}</body>`).window.document
  } finally {
    client.clear()
  }
}

test('an operator reads each step of the run in plain words, with its length', () => {
  const document = render(true, row(greeting))
  const section = document.querySelector('[data-testid="run-timing"]')
  assert.ok(section)
  assert.equal(section.querySelector('h3')?.textContent, 'Timing')
  assert.match(section.textContent ?? '', /41\.3s from the message to the reply/)
  const lines = [...document.querySelectorAll('[data-testid="run-timing-line"]')].map((line) => line.textContent)
  assert.equal(lines.length, 7)
  assert.match(lines[0] ?? '', /^Waiting for the message to be picked up1s$/)
  assert.match(lines[3] ?? '', /^Getting ready: conversation, tools and permissions6\.1s$/)
  assert.match(lines[4] ?? '', /^Model call for the answer, on the computer/)
  assert.match(lines[4] ?? '', /started 11\.2s after the message · the computer picked it up after 2\.8s/)
  assert.match(lines[4] ?? '', /about 12,216 prompt tokens20\.6s$/)
  assert.match(lines[5] ?? '', /^Model call checking the answer is complete, on the computer/)
  assert.match(lines[6] ?? '', /^Saving and sending the reply900ms$/)
})

test('an operator reads the memory block against its budget and each bounded section of the prompt', () => {
  const attempts = greeting!.attempts.map((attempt, index) => index === 0 ? { ...attempt, memoryBudgetTokens: 480,
    promptTokensByAdapter: { ...attempt.promptTokensByAdapter, memory_cards: 30, memory_learned: 70,
      memory_thoughts: 160, todo_facts: 170, admitted_checkpoint: 310 } } : attempt)
  const document = render(true, row({ ...greeting!, attempts }))
  const groups = [...document.querySelectorAll('[data-testid="run-timing-memory"]')]
  assert.equal(groups.length, 1)
  const group = groups[0]!
  assert.match(group.textContent ?? '', /^Memory: about 260 of 480 budgeted tokens/)
  assert.deepEqual([...group.querySelectorAll('li')].map((item) => item.textContent), [
    'How to treat the person asking: 30', 'Procedures: 0', 'Recalled memories: 160', 'Learned memories: 70',
    'To-do facts: 170', 'Checkpoint note: 310',
  ])
})

test('a run without a stage record says when one appears', () => {
  const document = render(true, row(null))
  assert.match(document.body.textContent ?? '', /No timing has been recorded for this run yet\./)
  assert.equal(document.querySelectorAll('[data-testid="run-timing-line"]').length, 0)
})

test('nobody but an operator sees the section at all', () => {
  const document = render(false, row(greeting))
  assert.equal(document.querySelector('[data-testid="run-timing"]'), null)
  assert.equal(document.body.textContent, '')
})
