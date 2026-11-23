import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { ApprovalRequestRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement } from 'react'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { ApprovalGate } from '../src/components/features/channels/ApprovalGate.js'
import { approvalKeys } from '../src/facades/approvals/keys.js'
import { AgentIdentityProvider } from '../src/providers/AgentIdentityProvider.js'
import { AuthSessionProvider } from '../src/providers/AuthSessionProvider.js'
import { ToastProvider } from '../src/providers/ToastProvider.js'
import { renderLoadedMarkup } from './support/render-loaded-markup.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

/**
 * The conversation card for a DeepCRM request, drawn from the message
 * metadata the worker's suspension writes (`execute/approval-suspend.ts`,
 * pinned in `worker/test/db/deepcrm-approvals.test.ts`) and the request row
 * the API serves. The card is DeepCRM's own — its words, its viewer states,
 * the role DeepCRM named — and never the generic tool gate, including for a
 * card the previous worker stamped `tool.invoke`.
 */

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5455/' })
const apiClient = {
  delete: async () => ({}),
  get: async () => null,
  patch: async () => ({}),
  post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

const APPROVAL_ID = '66666666-6666-4666-8666-666666666666'

const row = (requiredRole: 'admin' | 'owner'): ApprovalRequestRecord => ({
  action: 'deepcrm.tool.continue',
  agentAccessCredentialId: null,
  agentId: '55555555-5555-4555-8555-555555555555',
  channelId: '44444444-4444-4444-8444-444444444444',
  context: {
    deepCrm: {
      agentName: 'Sales Assistant',
      argumentsSummary: 'record_id: rec_1',
      exposedName: 'mcp_crm_record_erase',
      kind: 'approval',
      message: 'Approve erasing Anna Novak?',
      requesterName: 'Ondrej',
      requesterUserId: '11111111-1111-4111-8111-111111111111',
      requiredRole,
      teamId: '33333333-3333-4333-8333-333333333333',
      teamName: 'Sales',
      tool: 'crm_record_erase',
    },
  },
  createdAt: '2026-09-29T09:00:00.000Z',
  expiresAt: '2026-09-30T08:00:00.000Z',
  id: APPROVAL_ID,
  organizationId: '77777777-7777-4777-8777-777777777777',
  projectId: null,
  reason: 'Approve erasing Anna Novak?',
  requesterId: '55555555-5555-4555-8555-555555555555',
  requiredApproverRole: null,
  resolution: null,
  resolutionNote: null,
  resolvedAt: null,
  resolverId: null,
  runId: '88888888-8888-4888-8888-888888888888',
  status: 'pending',
  taskId: null,
  teamId: '33333333-3333-4333-8333-333333333333',
  toolName: 'crm_record_erase',
  updatedAt: '2026-09-29T09:00:00.000Z',
})

/** The origin card exactly as the worker's suspension writes it. */
const workerCard = (action: string) => ({
  approvalGate: {
    action,
    approvalId: APPROVAL_ID,
    checkpointId: '99999999-9999-4999-8999-999999999999',
    runId: '88888888-8888-4888-8888-888888888888',
    status: 'pending',
    toolName: 'crm_record_erase',
  },
})

// The gate loads DeepCRM's card when a request is DeepCRM's, so each render is read once the card has arrived.
const render = async (
  metadata: Record<string, unknown>, approval: ApprovalRequestRecord, projectedReceipt = false,
): Promise<Document> => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: dom.window.localStorage,
    writable: true,
  })
  const client = new QueryClient()
  client.setQueryData(approvalKeys.detail(APPROVAL_ID), approval)
  try {
    const html = await renderLoadedMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(MemoryRouter, null,
          createElement(AuthSessionProvider, null,
            createElement(ApiClientProvider, { client: apiClient },
              createElement(ToastProvider, null,
                createElement(AgentIdentityProvider, null,
                  createElement(ApprovalGate, { metadata, projectedReceipt })))))))))
    return new JSDOM(`<body>${html}</body>`).window.document
  } finally {
    client.clear()
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

test('the card the worker posts for a DeepCRM request is DeepCRM\'s, with the role DeepCRM named', async () => {
  const doc = await render(workerCard('deepcrm.tool.continue'), row('owner'))
  const card = doc.querySelector('[data-deep-crm-kind]')
  assert.ok(card, 'the DeepCRM card, not the generic tool gate')
  assert.equal(card.getAttribute('data-deep-crm-kind'), 'approval')
  assert.match(doc.body.textContent ?? '', /Approve erasing Anna Novak\?/)
  assert.match(doc.body.textContent ?? '', /Only a team owner other than/, 'crm_record_erase is owner-only')
  assert.match((await render(workerCard('deepcrm.tool.continue'), row('admin'))).body.textContent ?? '',
    /A team admin or owner other than/)
})

test('a card the previous worker stamped tool.invoke still draws as DeepCRM\'s from the request row', async () => {
  const doc = await render(workerCard('tool.invoke'), row('owner'))
  assert.ok(doc.querySelector('[data-deep-crm-kind="approval"]'))
  assert.match(doc.body.textContent ?? '', /Only a team owner other than/)
})

test('a projected pending approval shows its live reason and decision status without approval controls', async () => {
  const doc = await render(workerCard('deepcrm.tool.continue'), row('owner'), true)
  const receipt = doc.querySelector('[data-testid="approval-receipt"]')
  assert.match(receipt?.textContent ?? '', /Approve erasing Anna Novak/)
  assert.match(receipt?.textContent ?? '', /Pending/)
  assert.equal(receipt?.querySelector('button'), null)
})
