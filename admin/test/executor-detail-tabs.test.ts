import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { ExecutorAccessViewResponse, ExecutorRecordResponse } from '@nessie/schemas'

import {
  EXECUTOR_TAB_VALUES,
  ExecutorDetailPanels,
  type ExecutorTab,
} from '../src/components/features/executors/ExecutorDetailPanels.js'

/**
 * A computer's page is five tabs the page's own strip selects
 * (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3). What each tab shows turns
 * on the reader's standing, and two of them answer a reader who administers
 * nothing: Overview says what the machine is, and a person's own changes to
 * review are theirs to apply whoever manages the machine.
 */

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const executorId = '00000000-0000-4000-8000-0000000000e2'
const timestamp = '2026-09-16T10:00:00.000Z'
const unavailable = async () => { throw new Error('unexpected API call') }
const apiClient = {
  delete: unavailable, get: unavailable, patch: unavailable, post: unavailable, put: unavailable,
} as ApiClient

const executor = {
  authorizationRevision: 1,
  createdAt: timestamp,
  id: executorId,
  label: 'Studio Mac',
  lastSeenAt: timestamp,
  profiles: ['workspace_sandbox'],
  scope: { kind: 'private', organizationId: '00000000-0000-4000-8000-0000000000a1' },
  status: 'offline',
  updatedAt: timestamp,
} as unknown as ExecutorRecordResponse

const revision = (revisionNumber: number, reviewStatus: 'active' | 'pending_review', operationKeys: string[]) => ({
  localPolicyDigest: `sha256:${String(revisionNumber).repeat(64).slice(0, 64)}`,
  operationKeys,
  profiles: ['workspace_sandbox'],
  reviewStatus,
  revision: revisionNumber,
})

const view = (canManage: boolean): ExecutorAccessViewResponse => ({
  canManage,
  descriptorRevisions: [
    revision(3, 'active', ['file.list', 'file.read']),
    // A newer report nobody approved yet offers nothing until it is.
    revision(4, 'pending_review', ['command.run', 'workspace.review', 'sandbox.stop']),
  ],
  effectiveAccess: { organizationRole: null, privateAssignment: canManage ? 'admin' : 'use', projectRole: null },
  executorId,
  sessions: [],
} as unknown as ExecutorAccessViewResponse)

const settled = (data: ExecutorAccessViewResponse | undefined, error: Error | null = null) => ({
  data, error, isError: error !== null, isLoading: false, refetch: () => undefined,
}) as never

const render = (tab: ExecutorTab, accessQuery: never): string => renderToStaticMarkup(
  createElement(MemoryRouter, { initialEntries: [`/admin/computers/${executorId}?tab=${tab}`] },
    createElement(QueryClientProvider, { client: new QueryClient() },
      createElement(ApiClientProvider, { client: apiClient },
        createElement(ExecutorDetailPanels, {
          accessQuery, executor, onPrepared: () => undefined, tab,
        })))),
)

test('the strip is Overview · Agents · Sharing · Sessions · Activity', () => {
  assert.deepEqual([...EXECUTOR_TAB_VALUES], ['overview', 'agents', 'sharing', 'sessions', 'activity'])
})

test('Overview says what the machine offers from its approved revision, in words', () => {
  const html = render('overview', settled(view(true)))
  assert.match(html, /Offline: work for it waits until it connects again\./)
  assert.match(html, /Last heard from/)
  assert.match(html, /Browse files/)
  assert.match(html, /Read files/)
  assert.doesNotMatch(html, /Run permitted programs/, 'an unapproved revision offers nothing yet')
  assert.doesNotMatch(html, /file\.list|pending_review/)
})

test('Overview for a reader the access view does not answer names who can see more', () => {
  const html = render('overview', settled(undefined, new Error('forbidden')))
  assert.match(html, /Only its administrators can see exactly what it offers\./)
})

test('Activity keeps a reader’s own changes to review without the machine’s activity', () => {
  const html = render('activity', settled(view(false)))
  assert.match(html, /Only this computer’s administrators can choose its agents and sharing/)
  assert.match(html, /Changes to review/)
  assert.doesNotMatch(html, /Recent work|Standing access/)
})

test('Activity for an administrator adds what the machine is doing', () => {
  const html = render('activity', settled(view(true)))
  assert.match(html, /Changes to review/)
  assert.match(html, /Recent work/)
  assert.doesNotMatch(html, /Only this computer’s administrators/)
})

test('Sessions a reader may open never wait on the access read', () => {
  const html = render('sessions', settled(undefined, new Error('forbidden')))
  assert.match(html, /Sessions you can open/)
  assert.match(html, /could not be loaded/, 'the local apps part still says it failed')
})
