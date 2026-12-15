import assert from 'node:assert/strict'
import test from 'node:test'

import { INTEGRATION_SLUGS, type AccountRecord } from '@nessie/schemas'

import {
  accountPagePath,
  agentsSummary,
  nextStepSentence,
  ownerLine,
  statusWordLabel,
} from '../src/components/features/accounts/account-presentation'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { INTEGRATIONS, integrationFor, integrationPath } from '../src/pages/admin/integrations/integrations'

// How an account is said on screen, and the Integrations shelf's registry:
// the five status words, who may use an account in words, where its page is,
// the finishing sentence after connecting, and every way each of the
// integrations can be connected.

const PROTOCOL = /\b(?:IMAP|SMTP|OAuth|MCP|Browserbase|Ledger|UOA|Infisical|cron|JSONL)\b/

const account = (overrides: Partial<AccountRecord> = {}): AccountRecord => ({
  actions: [],
  agents: { canManage: true, count: 0, rule: 'listed' },
  capabilities: [],
  connectedAt: '2026-09-26T10:00:00.000Z',
  detail: null,
  id: 'mailbox:8f3a5a00-0e64-4d10-a517-0d0b69c1d101',
  integration: null,
  kind: 'mailbox',
  label: 'me@example.com',
  lastActiveAt: null,
  owner: { displayName: null, isViewer: true, kind: 'person', userId: '8f3a5a00-0e64-4d10-a517-0d0b69c1d102' },
  purpose: 'mail',
  scope: 'person',
  service: 'imap',
  serviceName: 'Other email provider',
  status: { remedy: 'none', sentence: 'Connected.', word: 'connected' },
  ...overrides,
})

await initializeLocalization()

test('the five status words follow the viewer language', async () => {
  const previousLanguage = i18n.language
  try {
    await i18n.changeLanguage('en-GB')
    assert.deepEqual((['connected', 'error', 'needs_attention', 'not_finished', 'turned_off'] as const)
      .map(statusWordLabel), ['Connected', 'Error', 'Needs attention', 'Not finished', 'Turned off'])
    await i18n.changeLanguage('cs')
    assert.deepEqual((['connected', 'error', 'needs_attention', 'not_finished', 'turned_off'] as const)
      .map(statusWordLabel), ['Připojeno', 'Chyba', 'Vyžaduje pozornost', 'Nedokončeno', 'Vypnuto'])
  } finally {
    await i18n.changeLanguage(previousLanguage)
  }
})

test('who may use an account is said by its own rule, never as a raw count alone', () => {
  assert.equal(agentsSummary(account()), 'No agent may use this yet')
  assert.equal(agentsSummary(account({ owner: { kind: 'team', name: 'Support', teamId: 't' }, scope: 'team' })),
    'Set up agent access and choose incoming mail actions')
  assert.equal(agentsSummary(account({ agents: { canManage: true, count: 1, rule: 'listed' } })), '1 agent may use this')
  assert.equal(agentsSummary(account({ agents: { canManage: true, count: 3, rule: 'listed' } })), '3 agents may use this')
  assert.equal(agentsSummary(account({ agents: { canManage: false, count: null, rule: 'requester' } })), 'Any agent you talk to')
  assert.equal(agentsSummary(account({ agents: { canManage: false, count: 2, rule: 'assigned_agents' } })), '2 agents run on this')
  assert.equal(agentsSummary(account({ agents: { canManage: false, count: null, rule: 'not_used' } })), 'Not used by agents')
})

test('a person’s own account opens under Your settings, a team’s or the company’s under Company connections', () => {
  assert.equal(accountPagePath(account()), `/settings/accounts/${account().id}`)
  assert.equal(accountPagePath(account({ scope: 'team' })), `/admin/connections/${account().id}`)
  assert.equal(accountPagePath(account({ scope: 'organisation' })), `/admin/connections/${account().id}`)
  assert.equal(ownerLine(account({ owner: { kind: 'team', name: 'Support', teamId: 't' } })), 'Shared with Support')
  assert.equal(ownerLine(account()), null)
})

test('finishing a connection says what is still missing, never a bare tick', () => {
  assert.equal(nextStepSentence(account()), 'Connected. Choose which agents may use this mailbox.')
  assert.equal(
    nextStepSentence(account({ owner: { kind: 'team', name: 'Support', teamId: 't' }, scope: 'team' })),
    'Connected. Choose which shared agent may use this mailbox.',
  )
  assert.equal(nextStepSentence(account({ agents: { canManage: true, count: 2, rule: 'listed' } })), 'Connected.')
  // An account that is not connected says its own status sentence instead.
  assert.equal(
    nextStepSentence(account({ status: { remedy: 'reconnect', sentence: 'Stopped: sign in again.', word: 'needs_attention' } })),
    'Stopped: sign in again.',
  )
  assert.match(nextStepSentence(account({ agents: { canManage: false, count: null, rule: 'not_used' }, kind: 'tickets' })), /project/)
  assert.match(nextStepSentence(account({ agents: { canManage: false, count: null, rule: 'not_used' }, kind: 'comms' })), /automation/)
})

test('the Integrations shelf keeps each service at its owning page with every supported way to connect', () => {
  assert.deepEqual([...INTEGRATION_SLUGS].sort(), [
    'cloud-browser', 'deep-water', 'github', 'google-analytics', 'google-workspace',
    'jira', 'linear', 'local-ai', 'memory', 'microsoft-365', 'odoo', 'slack', 'trello',
  ])
  assert.deepEqual(Object.keys(INTEGRATIONS).sort(), [
    'cloud-browser', 'deep-water', 'github', 'google-workspace', 'jira', 'linear',
    'local-ai', 'memory', 'microsoft-365', 'slack', 'trello',
  ])
  // Catalog-backed connectors reuse the shared app page instead of a second integration view.
  for (const slug of ['odoo', 'google-analytics'] as const) {
    assert.equal(integrationPath(slug), `/admin/apps/${slug}`)
    assert.equal(integrationFor(slug), null)
  }
  for (const integration of Object.values(INTEGRATIONS)) {
    const slug = integration.slug
    assert.equal(integration.slug, slug)
    assert.equal(integrationPath(slug), `/admin/apps/integrations/${slug}`)
    for (const [scope, way] of Object.entries(integration.ways)) {
      assert.match(way.sentence, /^services\.[\w-]+\.(you|project|company)$/,
        `${slug}/${scope}: a stable catalog key`)
    }
    // Labels and headings name the service, never a protocol or a vendor behind it.
    assert.doesNotMatch(integration.name, PROTOCOL)
    assert.doesNotMatch(integration.about, PROTOCOL)
  }
  assert.equal(INTEGRATIONS['google-workspace'].ways.you.here, true)
  assert.equal(integrationFor('google-workspace')?.name, 'Google Workspace')
  assert.equal(integrationFor('gmail'), null)
  assert.equal(integrationFor('toString'), null)
  assert.equal(integrationFor(undefined), null)
})
