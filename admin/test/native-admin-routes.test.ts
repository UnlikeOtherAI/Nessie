import assert from 'node:assert/strict'
import test from 'node:test'
import { NATIVE_ADMIN_PAGES, NATIVE_FINANCE_SECTIONS, isComposePage, nativeAdminPage } from '@nessie/screen-bar'
import { canPresentNativeChatLocation } from '../src/layouts/admin-shell/native-chat-location'
import { isAndroidNativePage, isNativeAdminRoute, isNativeFinanceRoute, nativeStackForm,
  type NativeShellInfo } from '../src/lib/native-shell'
import { nativeStackScopeOf } from '../src/navigation/native-stack'
import { instructionsOpened } from '../src/components/features/agent-store/review/review-instructions'
import { programAccess } from '../src/pages/admin/native-admin/program-access'
import type { PairedAgentRow } from '../src/components/features/paired-agents/PairedAgentsTable'
import { toolPolicyTargetsKey } from '../src/facades/integrations/keys'
import { matchSurface } from '../src/navigation/surfaces'

test('tool policy reads separate teams, users and changes of authority', () => {
  const owner = { isOrganizationAdmin: true, teamId: 'blue', organizationId: 'studio', userId: 'owner' }
  const key = toolPolicyTargetsKey(owner)
  for (const other of [{ teamId: 'red' }, { isOrganizationAdmin: false }, { userId: 'guest' }]) {
    assert.notDeepEqual(key, toolPolicyTargetsKey({ ...owner, ...other }))
  }
})

test('tool registry links keep instance filters without admitting a different team', () => {
  const path = '/admin/advanced/tools'
  const id = '11111111-1111-4111-8111-111111111111'
  assert.equal(nativeAdminPage(path + '/' + id), 'toolDetail')
  assert.equal(nativeAdminPage(path + '?source=mcp-remote&status=pending_review&instance=' + id), 'tools')
  assert.equal(nativeAdminPage(path + '?deepWaterInstance=' + id + '&search=hello'), 'tools')
  assert.equal(nativeAdminPage(path + '?source=danger'), 'tools')
  for (const suffix of ['?source=danger&source=builtin', '?teamId=' + id, '?instance=invalid', '/bad']) {
    assert.equal(nativeAdminPage(path + suffix), undefined)
  }
})

test('usage filters address only a breakdown and a period', () => {
  const path = '/admin/usage?'
  assert.equal(nativeAdminPage(path + 'by=agent&period=year'), 'usage')
  for (const query of ['by=project', 'by=team&by=agent', 'period=all', 'operator=true', 'teamId=a']) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
})

test('pricing accepts pagination without team or role overrides', () => {
  const path = '/admin/advanced/pricing?'
  assert.equal(nativeAdminPage(path + 'limit=20&direction=forward&cursor=a%2Bb&page=2'), 'pricing')
  for (const query of ['limit=0', 'limit=2&limit=4', 'cursor=a%00b', 'page=-1', 'team=a', 'operator=1']) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
})

test('template member links accept package keys and member ids, never extra navigation segments', () => {
  const templates = '/admin/advanced/agent-templates/'
  for (const tail of ['a/add-agent', 'AB/add-agent', 'desk--1/agents/ok', 'desk/agents/../editor',
    'desk/agents/%2F', 'desk/agents/a-', 'desk/agents/' + 'x'.repeat(31), 'a'.repeat(41) + '/add-agent']) {
    assert.equal(nativeAdminPage(templates + tail), undefined)
  }
  assert.equal(nativeAdminPage(templates + 'ab/agents/c'), 'templateMember')
  for (const tab of ['team', 'listing', 'after', 'check', 'changes']) {
    assert.equal(nativeAdminPage(templates + 'ab?tab=' + tab), 'template')
  }
  assert.equal(nativeAdminPage(templates + 'ab?tab=team&tab=check'), undefined)
  assert.equal(nativeAdminPage(templates + 'ab?tab=publish'), undefined)
})

test('a supervisor alert can name only one specific thread', () => {
  const id = '10101010-1111-4000-8000-010101010101'
  const path = '/admin/people/' + id + '/conversations?conversation='
  assert.equal(nativeAdminPage(path + id), 'supervisedConversations')
  for (const suffix of ['other', id + '&conversation=' + id, id + '&team=other']) {
    assert.equal(nativeAdminPage(path + suffix), undefined)
  }
})

const ios: NativeShellInfo = { app: 'nessie', platform: 'ios', nativeStack: 1, chatPreview: 2,
  formFactor: 'phone', nativeAdmin: Object.keys(NATIVE_ADMIN_PAGES), chatApiOrigin: 'https://app.example' }
const android: NativeShellInfo = { ...ios, platform: 'android', nativeStack: undefined, chatPreview: undefined,
  androidPages: 2 }

test('Admin is native only on matching installed shells and the declared team routes', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true, value: { location: { origin: 'https://app.example' } },
  })
  try {
    const finance = { nativeClients: ['inbox'], nativeFinance: [...NATIVE_FINANCE_SECTIONS], nativeAdmin: undefined }
    const pathname = '/admin/finance'
    for (const section of ['', 'banks', 'access', 'employers', 'entities', 'issuer', 'labels', 'ledger', 'payroll', 'reporting']) {
      const search = section ? '?section=' + section : ''
      const address = pathname + search
      assert.equal(nativeAdminPage(address), undefined)
      for (const shell of [{ ...ios, ...finance }, { ...android, ...finance }]) {
        const admitted = shell.platform === 'ios' ? isNativeFinanceRoute : isAndroidNativePage
        assert.ok(admitted(address, shell), address)
        assert.equal(admitted(address, { ...shell, nativeFinance: [] }), false)
        assert.ok(canPresentNativeChatLocation(pathname, { pathname, search, hash: '' }, 'PUSH', null, shell))
      }
    }
    const wide = { ...ios, formFactor: 'large-phone-landscape', nativeClients: ['inbox'], nativeStack: undefined }
    assert.equal(nativeStackForm(wide, nativeStackScopeOf('/admin')), 'phone')
    assert.equal(nativeStackForm(wide, 'clients'), 'phone-split')
    assert.equal(isNativeAdminRoute('/admin/agents', { ...wide, nativeClients: [] }), false)
    assert.equal(isNativeAdminRoute('/admin/agents', { ...wide, chatPreview: undefined }), false)
    for (const [id, pattern] of Object.entries(NATIVE_ADMIN_PAGES)) {
      const idValue = '10101010-1111-4000-8000-010101010101'
      const path = pattern.replace(':key', 'paper-team').replace(':memberId', 'proof-reader')
        .replace(/:(communicationId|accountId)/, 'mailbox%3A' + idValue).replace(/:[^/]+/g, idValue)
      assert.equal(matchSurface(path)?.surface.root, path.startsWith('/settings/') ? '/settings' : '/admin')
      assert.equal(nativeAdminPage(path), id)
      assert.ok(isComposePage(path))
      assert.equal(nativeStackScopeOf(path), 'admin', path)
      for (const shell of [ios, { ...ios, formFactor: 'ipad' }, wide, android, { ...android, formFactor: 'tablet' }]) {
        assert.ok(isNativeAdminRoute(path, shell))
        assert.equal(isAndroidNativePage(path, shell), shell.platform === 'android')
        const location = { pathname: path, search: '', hash: '' }
        assert.ok(canPresentNativeChatLocation(path, location, 'PUSH', null, shell))
        assert.equal(canPresentNativeChatLocation(path,
          { ...location, state: { interfaceChatPresenter: 'web' } }, 'PUSH', null, shell), false)
        for (const change of [{ chatApiOrigin: 'https://other.example' }, { nativeAdmin: [] },
          { nativeAdmin: undefined }, { app: 'family' }]) {
          assert.equal(isNativeAdminRoute(path, { ...shell, ...change }), false)
        }
      }
      assert.equal(isNativeAdminRoute(path, { ...ios, nativeStack: undefined }), false)
      assert.equal(isNativeAdminRoute(path, { ...android, androidPages: 1 }), false)
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('Admin keeps the shared menu and only takes queries the page understands', () => {
  assert.equal(nativeAdminPage('/admin/agents?scope=built-in&cursor=a%2Fb&page=1&limit=25'), 'agents')
  assert.equal(nativeAdminPage('/admin/billing/invoices?billing_mode=sandbox'), 'billingInvoices')
  assert.equal(nativeAdminPage('/admin/billing/cycles?billing_mode=live'), 'billingCycles')
  assert.equal(nativeAdminPage('/admin/advanced/agent-store-review?status=decided'), 'storeReview')
  for (const path of ['/admin/billing/cycles?billing_mode=unknown',
    '/admin/security/programs/invalid', '/admin/personal/security/programs/invalid',
    '/admin/advanced/agent-store-review?status=all', '/admin/security/audit/invalid',
    '/admin/billing/invoices?billing_mode=live&billing_mode=sandbox', '/admin', '/settings', '/admin/site-agents/:installationId', '/admin/agents?page=Infinity', '/admin/agents?team=other', '/admin/agents?scope=mine&scope=shared',
    '/admin/agents?scope=unknown', '/admin/agents#edit', '/admin/advanced/super-users?agentCard=1',
    '/admin/../agents', '//admin/agents', '/admin/agents/extra/unknown', '/admin/agents?organizationId=other']) {
    assert.equal(nativeAdminPage(path), undefined, path)
    assert.equal(isComposePage(path), false, path)
  }
})

test('program settings require a personal grant and the selected team', () => {
  const credential: PairedAgentRow = {
    id: 'credential', label: 'Tool', createdAt: '2026-01-01', expiresAt: '2999-01-01', lastUsedAt: null,
    revokedAt: null, teams: [{ id: 'one', name: 'First' }, { id: 'two', name: 'Second' }], homeTeamId: 'one',
    scopes: ['coding_sessions_execute', 'mail_read'],
  }
  for (const id of ['one', 'two', 'three', undefined]) {
    const org = programAccess(credential, false, id)
    assert.deepEqual(org, { teamId: undefined, teams: false, canAdd: false, canExpand: false,
      showMail: false, chooseMail: false, launchTeam: undefined })
  }
  const home = programAccess(credential, true, 'one')
  assert.deepEqual(home, { teamId: 'one', teams: true, canAdd: false, canExpand: true,
    showMail: true, chooseMail: false, launchTeam: 'one' })
  const connected = programAccess(credential, true, 'two')
  assert.deepEqual(connected, { ...home, teamId: 'two', launchTeam: 'two', canExpand: false })
  const other = programAccess(credential, true, 'three')
  assert.deepEqual(other, { ...connected, teamId: 'three', launchTeam: undefined, chooseMail: true, canAdd: true })
  assert.equal(programAccess({ ...credential, allTeams: true }, true, 'one').canExpand, false)
  assert.equal(programAccess({ ...credential, resourceTeamId: 'one' }, true, 'three').canAdd, false)
  for (const fields of [{ expiresAt: '2020-01-01' }, { revokedAt: '2026-02-02' }, { scopes: [] }]) {
    const ended = { ...credential, ...fields }
    assert.equal(programAccess(ended, true, 'one').launchTeam, undefined)
    assert.equal(programAccess(ended, true, 'three').chooseMail, false)
  }
})

test('review links keep the selected version, item and section separate', () => {
  const id = '10101010-1111-4000-8000-010101010101'
  const page = '/admin/advanced/agent-store-review/' + id
  for (const query of ['tab=inside&group=instructions', 'tab=inside&item=' + id, 'tab=checks']) {
    assert.equal(nativeAdminPage(page + '?' + query), 'storeSubmission')
  }
  for (const query of ['tab=manage', 'group=anything', 'group=documents&item=' + id,
    'item=invalid', 'tab=inside&tab=checks', 'organizationId=' + id]) {
    assert.equal(nativeAdminPage(page + '?' + query), undefined)
  }
})

test('review approval requires opening every instruction item on this submission', () => {
  const items = [{ id: 'a', kind: 'identity' }, { id: 'b', kind: 'working_rules' },
    { id: 'c', kind: 'document' }] as const
  assert.equal(instructionsOpened([], new Set()), false)
  assert.equal(instructionsOpened(items, new Set(['a', 'c'])), false)
  assert.equal(instructionsOpened(items, new Set(['a', 'b'])), true)
})

test('the Agent Store accepts scoped channel returns and listing installation only from Browse', () => {
  const root = '/admin/agent-store?'
  for (const query of ['view=yours', 'view=browse&audience=team', 'audience=organization&install=design-team',
    'forChannel=10101010-1111-4000-8000-010101010101']) {
    assert.equal(nativeAdminPage(root + query), 'agentStore')
  }
  for (const query of ['install=..', 'view=yours&install=design-team', 'forChannel=other', 'teamId=other',
    'audience=team&audience=global', 'install=%2Fprivate']) {
    assert.equal(nativeAdminPage(root + query), undefined)
  }
})

test('listing links scope the install form to the visible listing and keep reviewer routes separate', () => {
  const address = '/admin/agent-store/story-editor'
  for (const suffix of ['', '?add=true', '?tab=versions', '?tab=manage', '?tab=about&install=story-editor',
    '?tab=inside&group=learned', '?tab=inside&item=10101010-1111-4000-8000-010101010101']) {
    assert.equal(nativeAdminPage(address + suffix), 'storeListing')
  }
  for (const suffix of ['%2Fmore', '/more', '?install=unknown', '?group=listing', '?add=other', '?tab=checks&tab=inside']) {
    assert.equal(nativeAdminPage(address + suffix), undefined)
  }
  assert.equal(nativeAdminPage('/admin/advanced/agent-store-review/10101010-1111-4000-8000-010101010101?tab=manage'), undefined)
})

test('agent history accepts direct and encoded exchange keys only for the selected agent', () => {
  const id = '10101010-1111-4000-8000-010101010101'
  const path = '/admin/agents/' + id + '/communications/'
  for (const key of ['mailbox:', 'delegation:', 'mailbox%3a', 'delegation%3A']) {
    assert.equal(nativeAdminPage(path + key + id), 'agentExchange')
  }
  for (const key of ['', 'mailbox%253A', 'unknown:', 'delegation%2F', 'mailbox:bad']) {
    assert.equal(nativeAdminPage(path + key + id), undefined)
  }
  assert.equal(nativeAdminPage(path + 'mailbox:' + id + '?team=other'), undefined)
})

test('system tool feedback carries valid report filters between the list and detail', () => {
  const base = '/admin/advanced/tool-feedback'
  const id = '10101010-1111-4000-8000-010101010101'
  const suffix = '?similarTo=' + id + '&query=sign+in&tool=mail&sort=similarity&page=2&limit=50&status=indexed'
  assert.equal(nativeAdminPage(base + suffix), 'toolFeedback')
  assert.equal(nativeAdminPage(base + '/' + id + suffix), 'feedbackReport')
  for (const bad of ['page=0', 'team=other', 'limit=101', 'similarTo=any', 'status=private', 'sort=all',
    'status=failed&status=pending', 'minimumSimilarity=2', 'query=' + 'a'.repeat(501)]) {
    assert.equal(nativeAdminPage(base + '?' + bad), undefined)
  }
})

test('computer session links preserve the provider and use only supported native viewers', () => {
  const list = '/admin/computers/sessions'
  const machine = '/admin/computers/10101010-1111-4000-8000-010101010101/sessions/'
  const detail = machine + 'thread%3A19'
  assert.equal(nativeAdminPage(machine + '72000000-0000-4000-8000-000000000009?source=t3'), 'computerSession')
  for (const source of ['all', 't3', 'codex', 'claude']) {
    assert.equal(nativeAdminPage(list + '?source=' + source), 'computerSessions')
  }
  for (const source of ['codex', 'claude', 'terminal', 'local-t3']) {
    assert.equal(nativeAdminPage(detail + '?source=' + source), 'computerSession')
  }
  for (const path of [list + '?source=terminal', list + '?source=t3&source=all', machine + '%2e%2e',
    machine + '%2Fnext', machine + '%', machine + '%00', detail + '?source=t3', detail + '?view=monitor',
    '/admin/computers/bad/sessions/a', detail + '?source=claude&team=other']) {
    assert.equal(nativeAdminPage(path), undefined, path)
  }
})

test('the Safeguarding queue and an individual case accept distinct addresses', () => {
  const base = '/admin/advanced/safeguarding'
  const item = base + '/10101010-1111-4000-8000-010101010101'
  assert.equal(nativeAdminPage(base + '?status=open'), 'safeguarding')
  assert.equal(nativeAdminPage(base + '?status=decided'), 'safeguarding')
  assert.equal(nativeAdminPage(item), 'safeguardingCase')
  for (const path of [item + '?status=open', base + '?status=waiting', base + '?status=open&status=decided',
    base + '/other', base + '?caseId=123', base + '?team=another']) assert.equal(nativeAdminPage(path), undefined)
})

test('operator telemetry accepts only its own breakdowns, independently of billing', () => {
  const path = '/admin/advanced/telemetry'
  assert.equal(nativeAdminPage(path + '?by=run&connectorBy=operation'), 'telemetry')
  assert.equal(nativeAdminPage(path + '?connectorBy=channel'), 'telemetry')
  for (const query of ['by=operation', 'connectorBy=run', 'by=channel&by=provider', 'billing_mode=live']) {
    assert.equal(nativeAdminPage(path + '?' + query), undefined)
  }
})

test('agent checklists require an agent and an item, with only the to-dos tab', () => {
  const id = '10101010-1111-4000-8000-010101010101'
  const agent = '/admin/agents/' + id
  for (const [section, page] of [['todos', 'agentTodo'], ['todo-templates', 'agentTodoTemplate']]) {
    const path = agent + '/' + section + '/'
    assert.equal(nativeAdminPage(path + id + '?tab=todos'), page)
    for (const tail of ['abc', id + '?team=x', id + '?tab=todos&tab=todos', id + '?tab=usage']) {
      assert.equal(nativeAdminPage(path + tail), undefined)
    }
  }
})

test('agent mailbox deep links require one scoped conversation for message selection', () => {
  const id = '10101010-1111-4000-8000-010101010101'
  const base = '/admin/agents/' + id + '/mailbox?'
  const selected = 'conversation=' + id + '&message=' + id
  for (const query of ['q=mock', 'mailboxFilter=sent&page=2&limit=25', selected, selected + '&mailboxFilter=spam']) {
    assert.equal(nativeAdminPage(base + query), 'agentMailbox')
  }
  for (const query of ['mailboxFilter=screening', 'message=' + id, 'conversation=../other', 'q=a&q=b',
    selected + '&message=' + id, 'team=' + id, 'organisation=' + id]) {
    assert.equal(nativeAdminPage(base + query), undefined)
  }
})

test('publishing opens only a specific agent and a valid item and review mode', () => {
  const id = '10101010-1111-4000-8000-010101010101'
  const path = '/admin/agents/' + id + '/publish'
  for (const tail of ['', '?item=' + id, '?show=prepared', '?show=changes&item=' + id]) {
    assert.equal(nativeAdminPage(path + tail), 'agentPublish')
  }
  for (const tail of ['?item=abc', '?show=source', '?show=prepared&show=changes', '?agentId=' + id, '?audience=global']) {
    assert.equal(nativeAdminPage(path + tail), undefined)
  }
})

test('the Apps catalogue accepts only its two filters without connection intents', () => {
  for (const tail of ['', '?tier=all&filter=installed', '?tier=integrations', '?filter=all']) {
    assert.equal(nativeAdminPage('/admin/apps' + tail), 'apps')
  }
  for (const tail of ['?filter=inactive', '?tier=unknown', '?filter=all&filter=installed', '?connect=true', '?teamId=other']) {
    assert.equal(nativeAdminPage('/admin/apps' + tail), undefined)
  }
})

test('Google consent only accepts its own result and never carries authorization data in Admin', () => {
  const path = '/admin/personal/google'
  for (const suffix of ['', '?connected=google', '?error=access_denied&provider=google']) {
    assert.equal(nativeAdminPage(path + suffix), 'google')
  }
  for (const suffix of ['?connected=microsoft', '?connected=google&state=x', '?code=123', '?error=access_denied&provider=slack']) {
    assert.equal(nativeAdminPage(path + suffix), undefined)
  }
})

test('the number list admits its own checkout returns and no payment authority', () => {
  const path = '/admin/phone-numbers'
  for (const query of ['?tab=numbers', '?tab=calls', '?tab=applications&uoa_billing=recurring_addon_cancel',
    '?uoa_billing=recurring_addon_success']) assert.equal(nativeAdminPage(path + query), 'phoneNumbers')
  for (const query of ['?tab=calls&tab=numbers', '?uoa_billing=checkout_complete', '?operation=123', '?tab=unknown']) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
})

test('individual phone numbers require a complete team and number address', () => {
  const id = '10101010-5555-4000-8000-010101010101'
  const team = '/admin/teams/' + id + '/phone-numbers/'
  assert.equal(nativeAdminPage(team + id), 'teamPhoneNumber')
  assert.equal(nativeAdminPage('/admin/phone-numbers/' + id), 'phoneNumber')
  for (const path of [team, team + 'new', team + id + '?teamId=' + id, team + id + '/settings',
    '/admin/teams/other/phone-numbers/' + id]) assert.equal(nativeAdminPage(path), undefined)
})

test('service integrations own one page and do not take sign-in parameters', () => {
  const prefix = '/admin/apps/integrations/'
  for (const slug of ['microsoft-365', 'google-workspace', 'jira', 'github', 'slack', 'local-ai', 'deep-water', 'memory']) {
    assert.equal(nativeAdminPage(prefix + slug), 'integration')
  }
  for (const tail of ['jira?token=123', 'github?state=123', 'memory/other', '%2F', '..']) {
    assert.equal(nativeAdminPage(prefix + tail), undefined)
  }
})

test('an app detail opens its own tabs and never a catalogue query', () => {
  assert.equal(nativeAdminPage('/admin/apps/t3-code'), 'app')
  assert.equal(nativeAdminPage('/admin/apps/t3-code?tab=connect'), 'app')
  assert.equal(nativeAdminPage('/admin/apps/deep-crm?tab=agents'), 'app')
  for (const tail of ['?app=t3-code', '?tab=unknown', '?tab=connect&team=other']) {
    assert.equal(nativeAdminPage('/admin/apps' + tail), undefined)
  }
})

test('batch jobs admit scoped item and document picker links', () => {
  const id = '10101010-5555-4000-8000-010101010101'
  const base = '/admin/automations/batch-jobs/'
  const source = '?sourcePageId=' + id + '&sourceVersionId=' + id
  assert.equal(nativeAdminPage(base + 'new' + source + '&format=xlsx&file-spaces-page=2'), 'newBatch')
  assert.equal(nativeAdminPage(base + id + '?item=' + id + '&prerequisites-limit=25'), 'batch')
  assert.equal(nativeAdminPage(base + id + '?page=3&scope=' + id + '&direction=forward&cursor=xyz'), 'batch')
  for (const bad of ['new?sourcePageId=' + id, 'new?format=json', 'new' + source + '&format=zip',
    'new?item=' + id, id + '?scope=unknown', id + '?item=other', id + '?limit=10&limit=15', id + '?my-page=1']) {
    assert.equal(nativeAdminPage(base + bad), undefined)
  }
})

test('announcements restrict article selection to a single news article', () => {
  const root = '/admin/advanced/announcements?'
  const id = '11111111-1111-4111-8111-111111111121'
  assert.equal(nativeAdminPage(root + 'tab=news&article=' + id), 'announcements')
  assert.equal(nativeAdminPage(root + 'tab=strip'), 'announcements')
  for (const bad of ['article=' + id, 'tab=news&article=bad', 'tab=news&tab=news', 'tab=strip&article=' + id,
    'tab=news&teamId=' + id]) assert.equal(nativeAdminPage(root + bad), undefined)
})

test('skill editing and history preserve the scope of the selected document', () => {
  const home = '/admin/advanced/skills', id = '/11111111-1111-4111-8111-111111111121'
  assert.equal(nativeAdminPage(home + '?status=draft&query=notes'), 'skills')
  assert.equal(nativeAdminPage(home + id + '?edit=new&title=SKILL.md'), 'skill')
  const path = home + id + '/pages' + id
  assert.equal(nativeAdminPage(path + '?history=1&history-page=2'), 'skillPage')
  assert.equal(nativeAdminPage(path + '?history=1&edit=1'), undefined)
  assert.equal(nativeAdminPage(path + '?team=other'), undefined)
})
