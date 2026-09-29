import assert from 'node:assert/strict'
import test from 'node:test'

import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { AlertRow } from '../src/components/shared/AlertRow.js'
import { getAlertLink, type UserAlertRecord } from '../src/facades/alerts/hooks.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()
const previousLanguage = i18n.language

// DeepCRM's owner alerts (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md
// step 7, team-enablement.md → "Sync and repair"): each names the team and
// opens the DeepCRM app page where its remedy is — the Agents tab to grant,
// the page's own line to Sync as me. No tool name or cause rides the bell.
const deepCrmAlert = (
  kind: 'deep_crm_tools_changed' | 'deep_crm_sync_health',
  deepCrmTeamName: string | null,
): UserAlertRecord => ({
  actorAgentId: null,
  actorDisplayName: null,
  actorUserId: null,
  boardSourceId: null,
  callId: null,
  channelId: null,
  channelLabel: null,
  createdAt: '2026-09-29T12:00:00.000Z',
  deepCrmTeamName,
  id: '77777777-7777-4777-8777-777777777777',
  kind,
  knowledgePageId: null,
  messageId: null,
  metadata: null,
  projectId: null,
  readAt: null,
  rootMessageId: null,
  taskId: null,
  threadId: null,
  triggerId: null,
  workflowRunId: null,
})

const rendered = (alert: UserAlertRecord) => renderToStaticMarkup(createElement(AlertRow, { alert }))

test('the tools alert names the team and what waits for the owner', () => {
  assert.match(rendered(deepCrmAlert('deep_crm_tools_changed', 'Sales')),
    />DeepCRM added or changed tools for Sales that need a grant</)
  assert.match(rendered(deepCrmAlert('deep_crm_tools_changed', null)),
    />DeepCRM added or changed tools that need a grant</)
})

test('the sync alert says the sign-in stopped, for that team', () => {
  assert.match(rendered(deepCrmAlert('deep_crm_sync_health', 'Sales')),
    />DeepCRM sync for Sales needs you to sign in again</)
  assert.match(rendered(deepCrmAlert('deep_crm_sync_health', null)),
    />DeepCRM sync needs you to sign in again</)
})

test('both follow the active locale', async () => {
  try {
    await i18n.changeLanguage('cs')
    assert.match(rendered(deepCrmAlert('deep_crm_sync_health', 'Sales')),
      />Synchronizace DeepCRM pro Sales vyžaduje, abyste se znovu přihlásili</)
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})

test('each opens the DeepCRM app page where its remedy is', () => {
  assert.deepEqual(getAlertLink(deepCrmAlert('deep_crm_tools_changed', 'Sales')), { to: '/admin/apps/deep-crm?tab=agents' })
  assert.deepEqual(getAlertLink(deepCrmAlert('deep_crm_sync_health', 'Sales')), { to: '/admin/apps/deep-crm' })
})
