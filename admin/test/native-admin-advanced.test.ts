import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeAdminPage } from '@nessie/screen-bar'
import { nativePresentationLocation } from '../src/layouts/admin-shell/native-chat-location'
import { readAdminFile } from '../src/pages/admin/native-admin/AdminFile'
import { workflowInsertionPoint } from '../src/pages/admin/native-admin/WorkflowCanvas'
import {
  CANVAS_CLASSIFIER_PORT_ROW_HEIGHT, CANVAS_NODE_HEIGHT, CANVAS_NODE_WIDTH,
} from '../src/lib/workflow-designer/constants'
import { getNodeHeight } from '../src/lib/workflow-designer/geometry'
import { AdminPresentation } from '../src/lib/native-admin-presentation'
import { policyKeys } from '../src/facades/policy/keys'
import { inferenceModelKeys } from '../src/facades/inference-models/keys'

test('adding steps leaves existing cards and their classifier outlets visible', () => {
  const center = { x: -80, y: 15 }
  const point = workflowInsertionPoint(center, [])
  const step = { ...point, id: 'a', label: 'Check', sourceId: 'check', config: {}, type: 'tool' as const }
  const next = workflowInsertionPoint(center, [step])
  assert.ok(next.y >= step.y + CANVAS_NODE_HEIGHT)
  const third = workflowInsertionPoint(center, [{ ...step, ...next }, step])
  assert.ok(third.y + CANVAS_NODE_HEIGHT <= step.y)
  assert.deepEqual(workflowInsertionPoint(center, [{ ...step, x: step.x + CANVAS_NODE_WIDTH }]), point)
  const branch = { ...step, type: 'classifier' as const }
  const bottom = branch.y + getNodeHeight(branch)
  const below = workflowInsertionPoint({ ...center, y: bottom }, [branch])
  assert.ok(below.y >= bottom)
  const lower = { ...step, y: step.y + CANVAS_NODE_HEIGHT + 5 }
  assert.deepEqual(workflowInsertionPoint(center, [lower], 'transform'), point)
  for (const kind of ['classifier', 'classify', 'gate', 'human_approval'] as const) {
    const inserted = workflowInsertionPoint(center, [lower], kind)
    assert.ok(inserted.y + CANVAS_NODE_HEIGHT + 2 * CANVAS_CLASSIFIER_PORT_ROW_HEIGHT <= lower.y)
  }
})

test('policy tabs and operator plan tabs have separate native addresses', () => {
  for (const query of ['', '?tab=audio', '?tab=models']) assert.equal(nativeAdminPage('/admin/models' + query), 'models')
  for (const query of ['?tab=eu', '?teamId=other', '?tab=audio&tab=models', '?page=2']) {
    assert.equal(nativeAdminPage('/admin/models' + query), undefined)
  }
  assert.equal(nativeAdminPage('/admin/advanced/models?tab=eu'), 'superModels')
  assert.equal(nativeAdminPage('/admin/advanced/models?tab=audio'), undefined)
  assert.equal(nativeAdminPage('/admin/advanced/models?model=proof&tab=models&page=1'), 'superModels')
})

test('model offers, scope and permission refusals are private to the current viewer', () => {
  const viewer = { organisation: 'studio', user: 'owner', team: 'blue', roles: ['owner'] }
  for (const change of [{ user: 'reader' }, { team: 'red' }, { roles: ['member'] }, { organisation: 'another' }]) {
    const other = { ...viewer, ...change }
    assert.notDeepEqual(inferenceModelKeys.tierOffers(viewer), inferenceModelKeys.tierOffers(other))
    assert.notDeepEqual(inferenceModelKeys.residency(viewer, 'team', 'blue'),
      inferenceModelKeys.residency(other, 'team', 'blue'))
  }
  assert.notDeepEqual(inferenceModelKeys.tierOffers(viewer, 'actor'), inferenceModelKeys.tierOffers(viewer))
})

test('secure entries are accepted only by the current explicit submission and never echoed', () => {
  const presentation = new AdminPresentation('/admin/personal/accounts')
  const calls: unknown[] = []
  let current = ''
  presentation.connect(value => { current = value })
  const track = (values: unknown) => calls.push(values)
  presentation.publish({ title: 'Example', items: [
    { id: 'name', kind: 'field', label: 'Name', value: '', form: 'edit', run: track },
    { id: 'entry', kind: 'secret', label: 'Entry', required: true, limit: 6, form: 'edit' },
    { id: 'save', kind: 'submit', label: 'Save', form: 'edit', run: track },
  ] })
  const { revision, screen } = JSON.parse(current)
  const [field, entry, submit] = screen.items
  assert.equal(entry.run, undefined)
  assert.equal(entry.value, undefined)
  const send = (command: number, data: unknown) => presentation.perform([revision, command, JSON.stringify(data)].join(':'))
  const sample = { name: 'Maple', entry: 'Sample' }
  send(field.run, sample)
  send(submit.run, { ...sample, entry: '' })
  send(submit.run, { ...sample, entry: 'Oversize' })
  send(submit.run, { name: 'Maple' })
  assert.deepEqual(calls, [])
  send(field.run, { name: 'Maple' })
  send(submit.run, sample)
  assert.equal(current.includes(sample.entry), false)
  presentation.publish({ title: 'Elsewhere', items: [] })
  send(submit.run, sample)
  assert.deepEqual(calls, [{ name: 'Maple' }, sample])
})

test('native account links use a listed subject and only admit the provider return on personal routes', () => {
  const id = '10101010-5555-4000-8000-010101010101'
  const homes = {
    'personal/accounts': 'personalAccount', 'personal/google': 'googleAccount',
    connections: 'companyAccount', 'email-addresses': 'emailAccount',
  }
  for (const [home, page] of Object.entries(homes)) {
    const base = '/admin/' + home + '/'
    for (const kind of ['app', 'comms', 'mailbox', 'ai-plan', 'tickets', 'browser']) {
      for (const separator of [':', '%3A', '%3a']) {
        const path = base + kind + separator + id
        assert.equal(nativeAdminPage(path), page)
        assert.equal(nativeAdminPage(path + '?team=other'), undefined)
        assert.equal(nativeAdminPage(path + '?reviewChannel=team'), home.startsWith('personal') ? page : undefined)
      }
    }
    for (const part of ['computer:' + id, 'mailbox%253A' + id, 'mailbox:' + id + '%2Fagents', 'app:', id]) {
      assert.equal(nativeAdminPage(base + part), undefined)
    }
  }
})

test('mailbox setup is bound to the current team and accepts only the Clients variant', () => {
  const path = '/admin/email-addresses/new'
  assert.equal(nativeAdminPage(path), 'newEmail')
  assert.equal(nativeAdminPage(path + '?clients=1'), 'newEmail')
  for (const query of ['?clients=1&clients=1', '?clients=1&teamId=other', '?clients=2', '?scope=user']) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
})

test('email lists, signature library and company connections use separate native pages', () => {
  const path = '/admin/email-addresses'
  for (const suffix of ['', '?tab=addresses', '?tab=signature']) {
    assert.equal(nativeAdminPage(path + suffix), 'emailAddresses')
  }
  assert.equal(nativeAdminPage('/admin/connections'), 'connections')
  assert.equal(nativeAdminPage('/admin/connections?teamId=other'), undefined)
  assert.equal(nativeAdminPage(path + '?tab=signature&teamId=other'), undefined)
  assert.equal(nativeAdminPage(path + '?tab=signature&tab=addresses'), undefined)
})

test('phone applications only resume well-formed application, country and payment references', () => {
  const root = '/admin/phone-numbers/'
  const id = '10101010-5555-4000-8000-010101010101'
  const other = '10101010-5555-4000-8000-010101010102'
  const application = root + 'applications/' + id
  const start = root + 'new?country=GB&application=' + id
  for (const step of ['requirements', 'verification', 'review', 'chooseNumber']) {
    assert.equal(nativeAdminPage(application + '?step=' + step), 'phoneApplication')
    assert.equal(nativeAdminPage(start + '&business=' + id + '&step=' + step), 'newPhoneNumber')
  }
  assert.equal(nativeAdminPage(start + '&step=chooseNumber&operation=' + id + '%2C' + other), 'newPhoneNumber')
  for (const bad of ['country=UK&country=DE', 'country=EU&teamId=' + id, 'country=a', 'business=x', 'step=pay',
    'operation=' + id, 'country=GB&application=' + id + '&operation=' + id + ',' + id]) {
    assert.equal(nativeAdminPage(root + 'new?' + bad), undefined)
  }
  assert.equal(nativeAdminPage(application + '?step=business'), undefined)
  assert.equal(nativeAdminPage(application + '?step=review&step=requirements'), undefined)
})

test('connected accounts handles each personal tab, service return and ticket sign-in continuation', () => {
  const path = '/admin/personal/accounts'
  const token = 'x'.repeat(43)
  for (const tab of ['mail', 'chat', 'tickets', 'browsers', 'ai', 'apps']) {
    assert.equal(nativeAdminPage(path + '?tab=' + tab), 'personalAccounts')
  }
  for (const query of ['connected=google', 'connected=microsoft', 'provider=slack&error=access_denied',
    'tab=tickets&boardState=' + token]) assert.equal(nativeAdminPage(path + '?' + query), 'personalAccounts')
  for (const query of ['scope=other', 'tab=mine', 'provider=google', 'tab=ai&tab=chat', 'connected=foo',
    'tab=ai&boardState=' + token, 'tab=tickets&boardState=bad']) {
    assert.equal(nativeAdminPage(path + '?' + query), undefined)
  }
})

test('team detail accepts only known tabs and keeps the target team in the address', () => {
  const team = '/admin/teams/10101010-5555-4000-8000-010101010101'
  for (const tab of ['general', 'overrides', 'phoneNumbers']) {
    assert.equal(nativeAdminPage(team + '?tab=' + tab), 'team')
  }
  for (const query of ['tab=general&teamId=other', 'tab=general&tab=overrides', 'tab=admin']) {
    assert.equal(nativeAdminPage(team + '?' + query), undefined)
  }
})

test('native picture and application receipts enforce distinct types, sizes and sample mode', async () => {
  const file = { name: 'fixture', type: 'image/png', size: '3', data: 'YWJj' }
  assert.equal(await readAdminFile(file, 'teamAvatar')?.text(), 'abc')
  assert.equal(readAdminFile({ ...file, type: 'application/pdf' }, 'teamAvatar'), null)
  assert.equal(readAdminFile({ ...file, type: 'image/webp' }, 'sms'), null)
  assert.equal(readAdminFile({ ...file, size: 1_048_577 }, 'teamAvatar', true), null)
  assert.equal(readAdminFile({ ...file, size: 5_000_001 }, 'sms', true), null)
  assert.equal(readAdminFile({ ...file, size: 2 }, 'sms'), null)
  assert.equal(readAdminFile({ ...file, data: undefined }, 'sms'), null)
  const sample = readAdminFile({ ...file, data: undefined, type: 'application/pdf' }, 'sms', true)
  assert.equal(sample?.size, 3)
  assert.deepEqual([...new Uint8Array(await sample!.arrayBuffer())], [0, 0, 0])
})

test('Computers consume the private parts of pairing and review links outside native addresses', () => {
  const id = '10101010-5555-4000-8000-010101010101'
  for (const [pathname, page] of [['/admin/computers', 'computers'], ['/admin/personal/computers', 'personalComputers']]) {
    for (const search of ['', '?create=1', '?page=2&limit=10', '?accessChange=' + id,
      '?promotion=' + id, '?create=project&scopeProjectId=' + id]) {
      assert.equal(nativeAdminPage(pathname + search), page)
    }
    const pairing = { pathname, hash: '', search: '?create=1&code=12345678' }
    const review = { pathname, hash: '#confirmationToken=example', search: '?accessChange=' + id }
    assert.equal(nativePresentationLocation(pairing).search, '?create=1')
    assert.equal(nativePresentationLocation(review).hash, '')
    assert.equal(pairing.search, '?create=1&code=12345678')
    assert.equal(review.hash, '#confirmationToken=example')
    for (const search of ['?create=1&code=12345678', '?accessChange=other', '?promotion=' + id + '&accessChange=' + id,
      '?promotion=' + id + '&create=1', '?scopeProjectId=' + id, '?create=1&teamId=' + id, '?confirmationToken=example']) {
      assert.equal(nativeAdminPage(pathname + search), undefined)
    }
  }
})

test('native computer sections limit session reviews to the computer that owns them', () => {
  const id = '10101010-5555-4000-8000-010101010101'
  const machine = '/admin/computers/' + id + '?'
  for (const tab of ['overview', 'agents', 'people', 'sessions', 'activity', 'sync']) {
    assert.equal(nativeAdminPage(machine + 'tab=' + tab), 'computer')
  }
  const sessions = machine + 'tab=sessions&source=t3&'
  for (const review of ['executionKeys=1', 'executionEnrollment=' + 'a'.repeat(64), 'retainedImport=1',
    'retainedEnrollment=' + id, 'retainedGrant=' + id]) assert.equal(nativeAdminPage(sessions + review), 'computer')
  for (const query of ['tab=agents&teamId=' + id, 'tab=sync&executionKeys=1', 'source=t3&retainedGrant=' + id,
    'tab=sessions&source=claude&retainedImport=1', 'tab=sessions&retainedGrant=' + id + '&retainedEnrollment=' + id,
    'tab=sessions&executionKeys=1&retainedImport=1', 'tab=sessions&executionEnrollment=bad', 'tab=people&tab=agents']) {
    assert.equal(nativeAdminPage(machine + query), undefined)
  }
})

test('only a single telephone challenge is consumed outside the native Profile address', () => {
  const pathname = '/admin/personal/profile'
  const hash = '#telephoneChallenge=10101010-5555-4000-8000-010101010101'
  const location = { pathname, search: '', hash }
  assert.equal(nativeAdminPage(pathname), 'profile')
  assert.equal(nativePresentationLocation(location).hash, '')
  assert.equal(location.hash, hash)
  for (const value of [hash + '&team=other', hash + '&' + hash.slice(1), '#telephoneChallenge=garbage']) {
    assert.equal(nativePresentationLocation({ ...location, hash: value }).hash, value)
  }
  assert.equal(nativeAdminPage(pathname + '?code=123456'), undefined)
  assert.equal(nativeAdminPage(pathname + '?team=another'), undefined)
  const file = { name: 'example.png', type: 'image/png', size: 1_100_000 }
  assert.equal(readAdminFile(file, 'teamAvatar', true), null)
  assert.equal(readAdminFile(file, 'profileAvatar', true)?.size, file.size)
  assert.equal(readAdminFile({ ...file, type: 'application/pdf' }, 'profileAvatar', true), null)
  assert.equal(readAdminFile({ ...file, size: 5_000_001 }, 'profileAvatar', true), null)
})

test('Appearance limits tabs to their own settings and accepts only a small theme archive', () => {
  const path = '/admin/personal/appearance'
  for (const suffix of ['', '?tab=colours', '?tab=sections', '?tab=styles', '?tab=portraits']) {
    assert.equal(nativeAdminPage(path + suffix), 'appearance')
  }
  for (const suffix of ['?team=other', '?tab=colours&tab=styles', '?tab=unknown', '?tab=styles&scope=organization']) {
    assert.equal(nativeAdminPage(path + suffix), undefined)
  }
  const zip = { type: 'application/zip', size: 128 * 1024, name: 'example.zip' }
  assert.equal(readAdminFile(zip, 'themeArchive', true)?.size, zip.size)
  assert.equal(readAdminFile({ ...zip, size: zip.size + 1 }, 'themeArchive', true), null)
  assert.equal(readAdminFile({ ...zip, type: 'image/png' }, 'themeArchive', true), null)
  for (const purpose of ['teamAvatar', 'profileAvatar', 'sms'] as const) {
    assert.equal(readAdminFile(zip, purpose, true), null)
  }
})

test('Access Rules accepts pagination, never a URL-selected authority or target team', () => {
  const path = '/admin/advanced/access-rules'
  assert.equal(nativeAdminPage(path), 'accessRules')
  assert.equal(nativeAdminPage(path + '?cursor=test&direction=forward&page=2&limit=25'), 'accessRules')
  for (const value of ['team=other', 'actor=admin', 'limit=5&limit=20', 'scope=organization', 'role=owner']) {
    assert.equal(nativeAdminPage(path + '?' + value), undefined)
  }
  const current = policyKeys.page('user', 'org', 'blue')
  assert.notDeepEqual(current, policyKeys.page('user', 'org', 'red'))
  assert.notDeepEqual(current, policyKeys.page('another', 'org', 'blue'))
})

test('app links preserve the intent to review and only allow scoped Xero requests', () => {
  const prefix = '/admin/apps/'
  const id = '11111111-1111-4111-8111-111111111111'
  for (const tab of ['about', 'connect', 'accounts', 'agents', 'manage']) {
    assert.equal(nativeAdminPage(prefix + 'proof?tab=' + tab), 'app')
  }
  assert.equal(nativeAdminPage(prefix + 'proof?connect=true'), 'app')
  assert.equal(nativeAdminPage(prefix + 'integrations/google-workspace'), 'integration')
  const query = '?tab=about&connection=' + id + '&proposal=' + id
  assert.equal(nativeAdminPage(prefix + 'xero' + query), 'app')
  for (const path of ['proof' + query, 'xero?proposal=' + id, 'xero?connection=x', 'proof?teamId=' + id,
    'proof?tab=about&tab=agents', 'proof?connect=1', 'proof?authorizationUrl=bad', 'other%2Fproof']) {
    assert.equal(nativeAdminPage(prefix + path), undefined)
  }
})

test('Security separates tab-owned filters and consumes private program arrivals before native navigation', () => {
  const pathname = '/admin/security'
  for (const query of ['', '?status=revoked', '?tab=devices', '?tab=document-sharing', '?tab=sso',
    '?tab=programs', '?tab=audit&actor=svc.api&outcome=denied&from=2026-12-01&page=2']) {
    assert.equal(nativeAdminPage(pathname + query), 'security')
  }
  for (const query of ['?tab=audit&tab=keys', '?tab=devices&actor=user', '?tab=keys&status=other',
    '?tab=programs&code=fixture', '?authorize=fixture', '?tab=audit&outcome=invalid', '?tab=keys&team=another']) {
    assert.equal(nativeAdminPage(pathname + query), undefined)
  }
  for (const [search, safe] of [['?code=fixture', ''], ['?tab=programs&authorize=fixture', '?tab=programs'],
    ['?code=first&authorize=second&code=third', '']] as const) {
    assert.deepEqual(nativePresentationLocation({ pathname, search, hash: '' }), { pathname, search: safe, hash: '' })
  }
})

test('Organisation accepts its own two tabs and rejects unrelated team selection', () => {
  assert.equal(nativeAdminPage('/admin/organisation'), 'organisation')
  for (const tab of ['profile', 'appearance']) {
    assert.equal(nativeAdminPage('/admin/organisation?tab=' + tab), 'organisation')
  }
  for (const query of ['?tab=devices', '?tab=profile&team=another', '?tab=profile&tab=appearance']) {
    assert.equal(nativeAdminPage('/admin/organisation' + query), undefined)
  }
})

test('Billing recognises its own return intents without accepting checkout payloads or mode overrides', () => {
  const path = '/admin/billing'
  for (const suffix of ['', '?billing_region=unset', '?billing_region=created', '?uoa_billing=checkout_complete',
    '?uoa_billing=checkout_cancelled']) assert.equal(nativeAdminPage(path + suffix), 'billing')
  for (const suffix of ['?billing_mode=live', '?teamId=other', '?uoa_billing=recurring_addon_success',
    '?uoa_billing=checkout_complete&payment=paid', '?billing_region=unset&billing_region=created']) {
    assert.equal(nativeAdminPage(path + suffix), undefined)
  }
})

test('People can select lists but cannot supply another team, role or ownership target', () => {
  const path = '/admin/people'
  const id = '3eda5ff1-15f8-465a-a968-72857bb6cd35'
  for (const query of ['', '?invite=1', '?tab=pending', '?tab=guests', '?tab=active&status=deactivated',
    '?tab=organisation&limit=50', '?tab=automatic&automaticMembershipRule=' + id]) {
    assert.equal(nativeAdminPage(path + query), 'people')
  }
  for (const query of ['team=' + id, 'teamId=' + id, 'scope=organization', 'role=owner', 'transfer=' + id,
    'invite=true', 'tab=active&tab=organisation', 'automaticMembershipRule=bad', 'status=all']) {
    assert.equal(nativeAdminPage(path + '?' + query), undefined)
  }
})

test('native trigger history keeps the trigger scope and rejects unrelated controls', () => {
  const id = 'b1f62528-8f27-421b-b4f2-cf8c06347364'
  const path = '/admin/automations/triggers/' + id
  for (const query of ['', '?limit=25', '?direction=forward&cursor=abc&page=2&scope=' + id]) {
    assert.equal(nativeAdminPage(path + query), 'trigger')
  }
  for (const query of ['?team=other', '?page=3&page=2', '?scope=other', '?canManage=true', '?secret=example']) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
  assert.equal(nativeAdminPage('/admin/automations/triggers/other'), undefined)
})

test('the Automations list claims its three tabs, scoped links and known filters', () => {
  const id = 'b1f62528-8f27-421b-b4f2-cf8c06347364'
  const path = '/admin/automations'
  for (const query of ['', '?agent=' + id, '?trigger=' + id, '?status=done&type=ticket_changed&search=Proof',
    '?tab=batch-jobs&limit=50', '?tab=workflows&failedRuns=1&run=' + id,
    '?tab=workflows&template=' + id + '&installation=' + id + '&runs-page=2']) {
    assert.equal(nativeAdminPage(path + query), 'automations')
  }
  for (const query of ['?status=owner', '?project=other', '?tab=workflows&agent=' + id, '?tab=batch-jobs&run=' + id,
    '?status=active&status=done', '?teamId=' + id, '?tab=workflows&installation=outside']) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
  const json = { name: 'proof.json', size: 2, data: 'e30=', type: 'application/json' }
  assert.equal(readAdminFile(json, 'workflowFile')?.size, 2)
  assert.equal(readAdminFile(json, 'themeArchive'), null)
  assert.equal(readAdminFile({ ...json, type: 'image/png' }, 'workflowFile'), null)
})


test('agent creation admits one explicit mode and leaves team and model selection to the form', () => {
  for (const query of ['', '?mode=create', '?mode=configure']) {
    assert.equal(nativeAdminPage('/admin/agents/new' + query), 'newAgent')
  }
  for (const query of ['?mode=', '?mode=advanced', '?mode=create&mode=configure', '?teamId=other', '?model=test']) {
    assert.equal(nativeAdminPage('/admin/agents/new' + query), undefined)
  }
})

test('workflow designer limits the address to a template in the current team', () => {
  const designer = '/admin/automations/workflows/designer'
  const template = designer + '/27efc146-0b22-4fa1-a6d9-18004c45ff15'
  assert.equal(nativeAdminPage(designer), 'newWorkflow')
  assert.equal(nativeAdminPage(template), 'workflowDesigner')
  for (const path of [designer + '/other', designer + '?teamId=other', template + '?schema=2', template + '?edit=1']) {
    assert.equal(nativeAdminPage(path), undefined)
  }
})

test('team and ticket workflows admit only the version, view and explicit record IDs', () => {
  const path = '/admin/automations/workflows/designer?schema=2'
  const id = '27efc146-0b22-4fa1-a6d9-18004c45ff15'
  for (const query of ['', '&run=' + id, '&view=ticket&ticket=' + id, '&view=team']) {
    assert.equal(nativeAdminPage(path + query), 'newWorkflow')
  }
  for (const query of ['&run=1', '&view=other', '&ticket=other', '&schema=2', '&edit=1', '&teamId=' + id]) {
    assert.equal(nativeAdminPage(path + query), undefined)
  }
})

test('agent details keep entitled tab navigation, skill references and memory pages inside their agent', () => {
  const id = '11111111-1111-4111-8111-111111111121'
  const route = '/admin/agents/' + id
  for (const query of ['', '?assistant=help', '?tab=sub-agents&job=' + id, '?tab=documents&view=list',
    '?tab=memories&memoryScope=personal&saved-page=2', '?tab=skills&skill=' + id + '&skillPath=notes%2Ffirst.md',
    '?tab=activity&agentMessages-limit=50', '?tab=access', '?tab=advanced', '?tab=settings']) {
    assert.equal(nativeAdminPage(route + query), 'agent')
  }
  for (const query of ['tab=access&tab=about', 'tab=credentials', 'assistant=super', 'job=none',
    'skillPath=notes', 'skill=' + id + '&skillPath=..%2Ffile', 'tab=memories&teamId=' + id, 'memoryScope=all']) {
    assert.equal(nativeAdminPage(route + '?' + query), undefined)
  }
  assert.equal(nativeAdminPage('/admin/agents/new'), 'newAgent')
  assert.equal(nativeAdminPage('/admin/agents/not-an-id'), undefined)
})
