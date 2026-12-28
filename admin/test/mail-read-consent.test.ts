import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createInstance } from 'i18next'

import {
  describeScopes, SCOPE_ORDER, offeredScopes,
} from '../src/components/features/paired-agents/paired-agent-presentation.js'
import { agentAccessKeys } from '../src/facades/agent-access/keys.js'

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('mail reading is offered once when requested', () => {
  assert.equal(SCOPE_ORDER.filter((scope) => scope === 'mail_read').length, 1)
  assert.deepEqual(offeredScopes(['mail_read']), ['mail_read'])
})

test('mailbox choices are keyed by team and request, and live under the family roots', () => {
  const sales = agentAccessKeys.mailboxChoices('team-sales', 'request-1')
  assert.notDeepEqual(sales, agentAccessKeys.mailboxChoices('team-support', 'request-1'))
  assert.notDeepEqual(sales, agentAccessKeys.mailboxChoices('team-sales', 'request-2'))
  assert.deepEqual(sales.slice(0, 1), agentAccessKeys.all)
  // A revoke invalidates the credentials root, which must reach a credential's mailboxes.
  assert.deepEqual(agentAccessKeys.credentialMailboxes('credential', 'team').slice(0, 2), agentAccessKeys.credentials)
})

test('a decision sends mailboxes only while mail reading is granted', () => {
  for (const path of [
    'components/features/paired-agents/AuthorizeProgramDialog.tsx',
    'components/features/paired-agents/PairAgentDialog.tsx',
  ]) {
    const sent = /mailboxSelections: approve && granted\.includes\('mail_read'\) \? mailboxes : \[\]/u
    assert.match(source(path), sent, path)
  }
})

test('only the credential owner asks which mailboxes a program reads', () => {
  assert.equal(source('components/features/paired-agents/OrganizationProgramsSection.tsx')
    .includes('useAgentAccessCredentialMailboxes'), false)
  assert.match(source('pages/settings/PairedAgentDetailPage.tsx'), /ownCredential=\{!organization\}/u)
  assert.match(source('components/features/paired-agents/PairedAgentDetail.tsx'),
    /ownCredential && credential\.scopes\.includes\('mail_read'\)/u)
})

test('every doorway opens Programs and none starts a sign-in itself', () => {
  const doorway = source('components/features/paired-agents/MailAiAppsDoorway.tsx')
  assert.match(doorway, /PROGRAMS_PATH = '\/settings\/security\?tab=programs'/u)
  assert.equal(/window\.location|startCommsOAuth|connect_start/u.test(doorway), false)
  // The shared doorway names Programs by the menus' labels and links the AI-app guide (docs/standards/setup-flows.md).
  assert.match(doorway, /<SetupDoorway\b/u)
  assert.match(doorway, /guide=\{\{ href: AI_APPS_GUIDE_URL \}\}/u)
  assert.match(source('components/features/connected-mail/ConnectedMailAccounts.tsx'), /<MailAiAppsDoorway kind="mailbox" \/>/u)
  assert.match(source('pages/settings/AccountPage.tsx'), /<MailAiAppsDoorway kind="mailbox" \/>/u)
  assert.match(source('pages/comms/ChannelDetail.tsx'), /<MailAiAppsDoorway kind="channel" \/>/u)
  assert.match(source('pages/ConnectedMailPage.tsx'), /id: 'ai-apps', label: t\('mail\.aiApps'\), onSelect: openPrograms/u)
})

for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
  test(`${locale}: mail consent copy is complete and the summary names mail reading`, async () => {
    const settings = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/settings.json`, import.meta.url), 'utf8'))
    const mail = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/mailConnections.json`, import.meta.url), 'utf8'))
    const paired = settings.pairedAgents
    for (const key of ['cancelFailed', 'cancelling', 'retryCancel']) assert.ok(paired[key], key)
    for (const field of ['label', 'detail']) assert.ok(paired.scopes.mail_read[field])
    for (const key of [
      'chooseTitle', 'chooseAgain', 'automatic', 'retention', 'noneToChoose', 'loadFailed', 'loading', 'personal', 'shared', 'later',
      'clientsHistory', 'addTeamWithMail', 'addTeamWithoutMail', 'credentialTitle', 'credentialNone',
      'credentialEnded', 'credentialChange',
    ]) assert.ok(paired.mail[key], key)
    for (const key of ['title', 'mailbox', 'channel']) assert.ok(paired.mailDoorway[key], key)
    assert.ok(mail.mail.aiApps)
    for (const key of ['chooseTitle', 'noneToChoose', 'credentialTitle', 'credentialNone']) {
      assert.match(paired.mail[key], /\{\{team\}\}/u, key)
    }
    const i18n = createInstance()
    await i18n.init({ lng: locale, fallbackLng: false, resources: { [locale]: { settings } } })
    const t = i18n.getFixedT(locale, 'settings')
    assert.equal(describeScopes(['mail_read'], t), paired.scopeSummary.mailRead)
    assert.equal(describeScopes(['clients_read', 'mail_read'], t),
      [paired.scopeSummary.clientsRead, paired.scopeSummary.mailRead].join(paired.scopeSummary.separator))
  })
}
