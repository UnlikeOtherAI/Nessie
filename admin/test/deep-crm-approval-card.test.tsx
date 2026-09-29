import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { ApprovalRequestRecord } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'

import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { DeepCrmApprovalCard } from '../src/components/features/deep-crm/DeepCrmApprovalCard.js'
import { AuthSessionProvider } from '../src/providers/AuthSessionProvider.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

/**
 * Verification case 36, rendered: the DeepCRM card leads with DeepCRM's own
 * words, names the agent, the requester and the team, and never offers a
 * press the route would refuse — a viewer with no DeepCRM standing gets both
 * buttons disabled with the reason as their description. The viewer states
 * themselves are pinned in `deep-crm-approval-view.test.ts`.
 */

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5455/' })
const apiClient = {
  delete: async () => ({}),
  get: async () => null,
  patch: async () => ({}),
  post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

const render = (element: ReactElement): Document => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: dom.window.localStorage,
    writable: true,
  })
  try {
    const html = renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client: new QueryClient() },
        createElement(AuthSessionProvider, null,
          createElement(ApiClientProvider, { client: apiClient },
            createElement(MemoryRouter, null, element))))))
    return new JSDOM(`<body>${html}</body>`).window.document
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

const approval = (overrides: Partial<ApprovalRequestRecord> = {}): ApprovalRequestRecord => ({
  action: 'deepcrm.tool.continue',
  agentAccessCredentialId: null,
  agentId: '55555555-5555-4555-8555-555555555555',
  channelId: null,
  context: {
    deepCrm: {
      agentName: 'Sales Assistant',
      argumentsSummary: 'survivor_id: rec_1, merged_ids: [rec_2]',
      exposedName: 'mcp_crm_merge_records',
      kind: 'approval',
      message: "Approve merging 'Anna Novak' (B) into 'Anna Nováková' (A)?",
      requesterName: 'Ondrej',
      requesterUserId: '11111111-1111-4111-8111-111111111111',
      requiredRole: 'admin',
      teamId: '33333333-3333-4333-8333-333333333333',
      teamName: 'Sales',
      tool: 'crm_merge_records',
    },
  },
  createdAt: '2026-09-28T09:00:00.000Z',
  expiresAt: '2026-09-29T08:00:00.000Z',
  id: '66666666-6666-4666-8666-666666666666',
  organizationId: '77777777-7777-4777-8777-777777777777',
  projectId: null,
  reason: 'DeepCRM needs an approval.',
  requesterId: '55555555-5555-4555-8555-555555555555',
  requiredApproverRole: null,
  resolution: null,
  resolutionNote: null,
  resolvedAt: null,
  resolverId: null,
  runId: null,
  status: 'pending',
  taskId: null,
  teamId: '33333333-3333-4333-8333-333333333333',
  toolName: 'crm_merge_records',
  updatedAt: '2026-09-28T09:00:00.000Z',
  ...overrides,
})

test('a pending request: DeepCRM\'s words first, who asked, the tool — and no press without standing', () => {
  const doc = render(createElement(DeepCrmApprovalCard, { approval: approval(), gateStatus: 'pending', isError: false }))
  const card = doc.querySelector('[data-testid="approval-gate"]')!
  assert.equal(card.getAttribute('role'), 'group')
  const title = doc.getElementById(card.getAttribute('aria-labelledby') ?? '')
  assert.equal(title?.textContent, 'Approval needed · DeepCRM')
  const text = card.textContent ?? ''
  assert.match(text, /Approve merging 'Anna Novak' \(B\) into 'Anna Nováková' \(A\)\?/)
  // DeepCRM's own words already say who may approve; the card never repeats a role line.
  assert.doesNotMatch(text, /Requires admin\./)
  assert.match(text, /Sales Assistant · asked by Ondrej · in DeepCRM for Sales/)
  assert.match(text, /crm_merge_records/)
  // No session here, so no standing in Sales: both buttons refuse, and say why.
  const buttons = [...doc.querySelectorAll('button')]
  assert.deepEqual(buttons.map((button) => button.textContent), ['Reject', 'Approve'])
  assert.ok(buttons.every((button) => button.hasAttribute('disabled')))
  const reason = doc.getElementById(buttons[0]!.getAttribute('aria-describedby') ?? '')
  assert.equal(reason?.textContent, 'Sign in with UnlikeOtherAI in Sales to answer this.')
  assert.equal(doc.querySelector('input'), null, 'the note is offered only to someone who may approve')
})

test('a rejected request keeps who decided and the note beneath', () => {
  const doc = render(createElement(DeepCrmApprovalCard, {
    approval: approval({
      resolutionNote: 'Two different people.', resolvedAt: '2026-09-28T09:30:00.000Z', status: 'rejected',
    }),
    gateStatus: 'rejected',
    isError: false,
  }))
  assert.equal(doc.querySelectorAll('button').length, 0)
  assert.match(doc.querySelector('[data-testid="deep-crm-approval-resolved"]')?.textContent ?? '', /^Rejected by someone · /)
  assert.match(doc.body.textContent ?? '', /Two different people\./)
})

test('a request whose DeepCRM block cannot be read says so instead of drawing a card', () => {
  const doc = render(createElement(DeepCrmApprovalCard, {
    approval: approval({ context: { deepCrm: { kind: 'approval' } } }), gateStatus: 'pending', isError: false,
  }))
  assert.match(doc.body.textContent ?? '', /This request could not be read\./)
  assert.equal(doc.querySelectorAll('button').length, 0)
})
