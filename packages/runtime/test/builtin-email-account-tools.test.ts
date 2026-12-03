import assert from 'node:assert/strict'
import test from 'node:test'

import {
  BUILTIN_TOOL_DEFINITIONS,
  EMAIL_ACCOUNT_TOOL_DEFINITIONS,
  isEmailAccountTool,
  parseEmailAccountToolArgs,
  STRUCTURALLY_APPROVAL_GATED_TOOL_IDS,
} from '../src/index.js'

test('email account lifecycle tools are PA-only and separately named from message tools', () => {
  assert.deepEqual(
    EMAIL_ACCOUNT_TOOL_DEFINITIONS.map((tool) => tool.id),
    [
      'email_account_sync_settings',
      'email_account_clients_access',
      'email_account_actions_read',
      'email_account_actions_set',
      'email_account_list',
      'email_account_connect',
      'email_account_check',
      'email_account_disconnect',
      'email_account_agent_access',
      'email_account_update',
    ],
  )
  assert.ok(EMAIL_ACCOUNT_TOOL_DEFINITIONS.every((tool) => tool.personalAssistantOnly))
  assert.ok(EMAIL_ACCOUNT_TOOL_DEFINITIONS.every((tool) => tool.category === 'email-calendar'))
  assert.ok(
    EMAIL_ACCOUNT_TOOL_DEFINITIONS.every((tool) =>
      BUILTIN_TOOL_DEFINITIONS.some((registered) => registered.id === tool.id)
    ),
  )
})

test('disconnect is structurally approval gated while listing is read-only', () => {
  const disconnect = EMAIL_ACCOUNT_TOOL_DEFINITIONS.find(
    (tool) => tool.id === 'email_account_disconnect',
  )
  const list = EMAIL_ACCOUNT_TOOL_DEFINITIONS.find(
    (tool) => tool.id === 'email_account_list',
  )
  assert.equal(disconnect?.requiresApproval, true)
  assert.equal(disconnect?.safe, false)
  assert.equal(list?.safe, true)
  assert.equal(STRUCTURALLY_APPROVAL_GATED_TOOL_IDS.has('email_account_disconnect'), true)
})

test('the connection tool cannot accept a secret through model arguments', () => {
  const connect = EMAIL_ACCOUNT_TOOL_DEFINITIONS.find(
    (tool) => tool.id === 'email_account_connect',
  )
  assert.deepEqual(Object.keys(connect?.parameters.properties ?? {}), ['scope'])
  for (const forbidden of ['password', 'username', 'oauthCode', 'imapHost', 'smtpHost']) {
    assert.equal(connect?.parameters.properties[forbidden], undefined)
  }
  assert.match(connect?.description ?? '', /never ask them to paste an email password/)
})

/**
 * The lifecycle tools are a credential boundary.
 *
 * Each handler reads only the fields it knows, so an extra field was harmless
 * to the handler — and still travelled. `args` is what `summarizeToolInput`
 * writes into the task event, what a denial hands back to the model, and what
 * an approval freezes verbatim. A password or OAuth code the model was talked
 * into emitting became durable state without any handler touching it.
 */
test('a lifecycle call carrying a credential is refused, not quietly trimmed', () => {
  assert.throws(() => parseEmailAccountToolArgs('email_account_check', {
    accountId: '00000000-0000-4000-8000-000000000001',
    accountKind: 'mailbox',
    password: 'hunter2',
  }))

  assert.throws(() => parseEmailAccountToolArgs('email_account_connect', {
    oauthCode: '4/0AY0e-g7...',
    scope: 'user',
  }))

  assert.throws(() => parseEmailAccountToolArgs('email_account_list', {
    imapPassword: 'hunter2',
  }))
})

test('a lifecycle call keeps its own arguments', () => {
  assert.deepEqual(
    parseEmailAccountToolArgs('email_account_check', {
      accountId: '00000000-0000-4000-8000-000000000001',
      accountKind: 'mailbox',
    }),
    { accountId: '00000000-0000-4000-8000-000000000001', accountKind: 'mailbox' },
  )
  assert.deepEqual(parseEmailAccountToolArgs('email_account_connect', {}), { scope: 'user' })
  assert.deepEqual(parseEmailAccountToolArgs('email_account_list', {}), {})
})

test('a malformed id is refused rather than reaching a handler', () => {
  assert.throws(() => parseEmailAccountToolArgs('email_account_disconnect', {
    accountId: 'not-a-uuid',
    accountKind: 'mailbox',
  }))
  assert.throws(() => parseEmailAccountToolArgs('email_account_check', {
    accountId: '00000000-0000-4000-8000-000000000001',
    accountKind: 'imap',
  }))
})

test('every lifecycle tool is recognised, and nothing else is', () => {
  for (const id of [
    'email_account_sync_settings',
    'email_account_clients_access',
    'email_account_actions_read',
    'email_account_actions_set',
    'email_account_list',
    'email_account_connect',
    'email_account_check',
    'email_account_disconnect',
    'email_account_agent_access',
    'email_account_update',
  ]) assert.equal(isEmailAccountTool(id), true, id)
  assert.equal(isEmailAccountTool('gmail_draft_send'), false)
  assert.equal(isEmailAccountTool('mailbox_search'), false)
})


test('incoming tools expose exact read/set semantics and reject root inheritance before execution', () => {
  const ref = { accountId: '00000000-0000-4000-8000-000000000001', accountKind: 'mailbox' }
  const settings = { defaultAction: 'none', folderActions: { INBOX: 'inherit' } }
  assert.deepEqual(parseEmailAccountToolArgs('email_account_actions_set', { ...ref, settings }), { ...ref, settings })
  assert.throws(() => parseEmailAccountToolArgs('email_account_actions_set', { ...ref,
    settings: { defaultAction: 'inherit', folderActions: {} } }))
  assert.throws(() => parseEmailAccountToolArgs('email_account_actions_read', { ...ref, password: 'must-never-persist' }))
  assert.match(EMAIL_ACCOUNT_TOOL_DEFINITIONS.find((tool) => tool.id === 'email_account_actions_set')!.description,
    /never grants mailbox access, tools or automatic sending/)
})


test('email Clients access exposes explicit named roles and compatible strict helper controls', () => {
  const accountId = '00000000-0000-4000-8000-000000000001'
  const agentId = '00000000-0000-4000-8000-000000000002'
  assert.deepEqual(parseEmailAccountToolArgs('email_account_clients_access', { accountId }), { accountId })
  assert.deepEqual(parseEmailAccountToolArgs('email_account_clients_access', { accountId, agentId, allowed: true }),
    { accountId, agentId, allowed: true })
  assert.throws(() => parseEmailAccountToolArgs('email_account_clients_access', { accountId, allowed: true }))
  assert.throws(() => parseEmailAccountToolArgs('email_account_clients_access', { accountId, password: 'secret' }))
  for (const mode of ['on_request', 'draft', null]) {
    assert.deepEqual(parseEmailAccountToolArgs('email_account_clients_access', { accountId, agentId, mode }),
      { accountId, agentId, mode })
  }
  assert.throws(() => parseEmailAccountToolArgs('email_account_clients_access', { accountId, mode: 'auto' }))
  assert.throws(() => parseEmailAccountToolArgs('email_account_clients_access', { accountId, agentId, mode: 'auto' }))
  assert.throws(() => parseEmailAccountToolArgs('email_account_clients_access', { accountId, agentId,
    allowed: true, mode: 'auto' }))
  assert.throws(() => parseEmailAccountToolArgs('email_account_clients_access', { accountId, agentId, mode: 'responder' }))
  const definition = EMAIL_ACCOUNT_TOOL_DEFINITIONS.find((tool) => tool.id === 'email_account_clients_access')!
  assert.equal(definition.requiresLiveRequester, true)
  assert.match(definition.description, /Only one draft\/auto responder/)
  assert.match(definition.description, /fresh server-bound customer-question answer wake/)

})


test('recovery cadence shares strict API bounds and keeps read/set/reset distinct', () => {
  const ref = { accountId: '00000000-0000-4000-8000-000000000001', accountKind: 'mailbox' }
  for (const input of [ref, { ...ref, pollIntervalMinutes: 1 }, { ...ref, pollIntervalMinutes: null }]) {
    assert.deepEqual(parseEmailAccountToolArgs('email_account_sync_settings', input), input)
  }
  for (const pollIntervalMinutes of [0, 1441, 1.5, '1']) {
    assert.throws(() => parseEmailAccountToolArgs('email_account_sync_settings', { ...ref, pollIntervalMinutes }))
  }
  assert.throws(() => parseEmailAccountToolArgs('email_account_sync_settings', { ...ref, password: 'secret' }))
  for (const id of ['email_account_sync_settings', 'email_account_actions_set', 'email_account_clients_access']) {
    assert.equal(EMAIL_ACCOUNT_TOOL_DEFINITIONS.find((tool) => tool.id === id)?.requiresLiveRequester, true)
  }
})

test('an edit names what to change and can never carry a password, an address or a mail server', () => {
  const accountId = '00000000-0000-4000-8000-000000000001'
  const update = EMAIL_ACCOUNT_TOOL_DEFINITIONS.find((tool) => tool.id === 'email_account_update')
  assert.equal(update?.requiresLiveRequester, true)
  assert.equal(update?.safe, false)
  // A host is refused with the password: moving a mailbox sends its stored password to the new server.
  for (const forbidden of ['password', 'address', 'server', 'imapHost', 'smtpHost']) {
    assert.equal(update?.parameters.properties[forbidden], undefined)
    assert.throws(() => parseEmailAccountToolArgs('email_account_update', { accountId, [forbidden]: 'x@example.com' }))
  }
  assert.match(update?.description ?? '', /Never ask for or accept a password/)
  const rename = { accountId, label: 'Front desk' }
  assert.deepEqual(parseEmailAccountToolArgs('email_account_update', rename), rename)
  const servers = { accountId, imapPort: 993, smtpPort: 587, smtpSecurity: 'starttls' }
  assert.deepEqual(parseEmailAccountToolArgs('email_account_update', servers), servers)
  assert.throws(() => parseEmailAccountToolArgs('email_account_update', { accountId }), /at least one field/)
  assert.throws(() => parseEmailAccountToolArgs('email_account_update', { accountId, smtpPort: 70000 }))
})
