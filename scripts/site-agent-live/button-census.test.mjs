import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTION_ROLES, buttonCensusRequestDiagnostic, classifyButtonCensusRequest, compareAdvertisedActions,
  isActionElement, isButtonCensusRouteAllowed, readRouteTemplates, resolveButtonCensusApiOrigin,
  routeSkipReason, routeTemplateForPath, collectVisibleActionInventory } from './button-census.mjs'

const templates = ['/admin', '/admin/teams/:teamId', '/knowledge-base/spaces/:spaceId/items/*', '/channels/:channelId']

test('route census parses templates and resolves the most specific matching route', () => {
  const source = `export const SITE_AGENT_ROUTE_TEMPLATES = [\n  "/admin",\n  "/admin/teams/:teamId",\n  "/knowledge-base/spaces/:spaceId/items/*",\n] as const`
  assert.deepEqual(readRouteTemplates(source), templates.slice(0, 3))
  assert.equal(routeTemplateForPath('/admin/teams/team-private-value', templates), '/admin/teams/:teamId')
  assert.equal(routeTemplateForPath('/knowledge-base/spaces/space-private-value/items/folder/page', templates),
    '/knowledge-base/spaces/:spaceId/items/*')
  assert.equal(routeTemplateForPath('/channels/new', ['/channels/:channelId', '/channels/new']), '/channels/new')
  assert.equal(routeTemplateForPath('/channels/a/threads/b', ['/channels/:channelId', '/channels/:channelId/threads/:threadId']),
    '/channels/:channelId/threads/:threadId')
  assert.equal(routeTemplateForPath('/not-approved', templates), null)
  assert.throws(() => readRouteTemplates(source.replace('SITE_AGENT_ROUTE_TEMPLATES', 'OTHER')),
    (error) => error.code === 'ROUTE_TEMPLATES_UNAVAILABLE')
})

test('ordinary read-only routes remain in scope and only sensitive flows are explicitly excluded', () => {
  for (const route of ['/', '/admin/security', '/admin/security/programs/:credentialId', '/settings/security',
    '/admin/advanced/debug', '/admin/personal/google/:accountId', '/comms/accounts/connect', '/mail/:source/:accountId/compose']) {
    assert.equal(isButtonCensusRouteAllowed(route), false, route)
    assert.ok(routeSkipReason(route))
  }
  for (const route of ['/admin', '/admin/teams/:teamId', '/settings/profile', '/knowledge-base', '/channels',
    '/channels/:channelId', '/comms/inbox', '/mail/:source/:accountId', '/threads', '/unread-messages', '/feedback',
    '/admin/security/audit/:entryId']) {
    assert.equal(isButtonCensusRouteAllowed(route), true, route)
  }
})

test('button census includes native buttons with changed roles and custom actionable roles', () => {
  for (const role of ['checkbox', 'radio', 'switch']) {
    assert.ok(ACTION_ROLES.has(role))
    assert.equal(isActionElement('button', role), true)
  }
  for (const role of ['button', 'link', 'tab', 'menuitem']) assert.equal(isActionElement('div', role), true)
  assert.equal(isActionElement('a', 'generic', true), true)
  assert.equal(isActionElement('input', 'checkbox'), true)
  assert.equal(isActionElement('div', 'generic'), false)
})

test('browser inventory uses the page observer visible-text naming boundaries', async () => {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ headless: true, channel: 'chrome' })
  try {
    const page = await browser.newPage()
    await page.setContent(`<!doctype html><style>.gone{display:none}</style>
      <button><span>  Save </span><span> row </span><span class="gone">hidden</span></button>
      <button aria-label="Dismiss" title="different"><svg aria-hidden="true"></svg></button>
      <span id="label"><span>Open</span><span> item</span><span hidden>hidden</span></span>
      <button aria-labelledby="label"></button>
      <input id="check" type="checkbox"><label for="check"><span>Enabled</span></label>
      <input id="radio" type="radio"><label for="radio">Selected</label>
      <button title="tooltip only"><svg aria-hidden="true"></svg></button>
      <div role="button">Manual action</div><a href="/profile">Profile link</a>`)
    const inventory = await collectVisibleActionInventory(page)
    assert.deepEqual(inventory.controls.map(({ role, name }) => [role, name]), [
      ['button', 'Save row'], ['button', 'Dismiss'], ['button', 'Open item'], ['checkbox', 'Enabled'],
      ['radio', 'Selected'], ['button', ''], ['button', 'Manual action'], ['link', 'Profile link'],
    ])
    assert.equal(inventory.unnamed, 1)
  } finally { await browser.close() }
})

test('the live request guard allows reads and narrow session/page owners while blocking business writes', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const adminOrigin = 'https://app.nessie.works', apiOrigin = 'https://api.nessie.works'
  for (const method of ['GET', 'HEAD', 'OPTIONS']) assert.equal(classifyButtonCensusRequest(method, '/api/admin/people', id), 'read')
  for (const path of ['/api/auth/debug-login/redeem', '/api/auth/refresh']) {
    assert.equal(classifyButtonCensusRequest('POST', path, null, apiOrigin, adminOrigin, apiOrigin), 'auth_session')
  }
  assert.equal(classifyButtonCensusRequest('POST', '/api/presence/heartbeat', null, apiOrigin, adminOrigin, apiOrigin),
    'presence_heartbeat')
  assert.equal(classifyButtonCensusRequest('POST', '/api/push-surfaces/heartbeat', null, apiOrigin, adminOrigin, apiOrigin),
    'push_surface_heartbeat')
  assert.equal(classifyButtonCensusRequest('POST', `/api/site-agent/embed/${id}/page`, id, apiOrigin, adminOrigin, apiOrigin),
    'page_sync')
  for (const path of ['/api/site-agent/embed/' + id + '/chat', '/api/site-agent/embed/' + id + '/procedures',
    '/api/auth/me/preferences', '/api/people/invite']) {
    assert.equal(classifyButtonCensusRequest('POST', path, id), 'blocked_write', path)
  }
  assert.equal(classifyButtonCensusRequest('POST', '/login', id, 'https://app.nessie.works',
    'https://app.nessie.works'), 'blocked_write')
  assert.equal(classifyButtonCensusRequest('POST', '/api/auth/refresh', id, 'https://api.example.test',
    'https://app.nessie.works'), 'blocked_write')
  for (const path of ['/api/auth/refresh', '/api/auth/debug-login/redeem', '/api/presence/heartbeat',
    '/api/push-surfaces/heartbeat', `/api/site-agent/embed/${id}/page`]) {
    assert.equal(classifyButtonCensusRequest('POST', path, id, 'https://third-party.example', adminOrigin, apiOrigin),
      'blocked_write', path)
  }
  assert.equal(buttonCensusRequestDiagnostic('POST', `/api/site-agent/embed/${id}/page`, apiOrigin, adminOrigin, apiOrigin),
    'api:POST:site_agent')
  assert.equal(buttonCensusRequestDiagnostic('POST', `/api/admin/records/${id}/refresh`, apiOrigin, adminOrigin, apiOrigin),
    'api:POST:api_admin')
  assert.equal(buttonCensusRequestDiagnostic('POST', `/api/${id}/secret`, 'https://third-party.example', adminOrigin, apiOrigin),
    'third_party:POST:api_other')
})

test('API origin is exact and production default is limited to the known hosted admin', () => {
  assert.equal(resolveButtonCensusApiOrigin('https://app.nessie.works'), 'https://api.nessie.works')
  assert.equal(resolveButtonCensusApiOrigin('https://preview.example.test'), 'https://preview.example.test')
  assert.equal(resolveButtonCensusApiOrigin('https://app.nessie.works', 'https://api.example.test'), 'https://api.example.test')
  for (const invalid of ['http://api.example.test', 'https://api.example.test/path', 'https://user:pass@api.example.test',
    'https://api.example.test?token=value']) {
    assert.throws(() => resolveButtonCensusApiOrigin('https://app.nessie.works', invalid),
      (error) => error.code === 'API_ORIGIN_INVALID')
  }
})

test('coverage is a distinct-ref multiset comparison and refuses unnamed or incomplete scans', () => {
  const inventory = { unnamed: 0, controls: [
    { role: 'button', name: 'Open row', operations: ['click'] },
    { role: 'link', name: 'Open row', operations: ['click'] },
    { role: 'button', name: 'Open row', operations: ['click'] },
  ] }
  const snapshot = { status: 'observed', value: { truncated: false, capabilityStatus: 'ready', controls: [
    { ref: 'r1', role: 'button', name: 'Open row', operations: ['click'], disabled: false },
    { ref: 'r2', role: 'link', name: 'Open row', operations: ['click'], disabled: false },
    { ref: 'r3', role: 'button', name: 'Open row', operations: ['click'], disabled: false },
  ] } }
  assert.deepEqual(compareAdvertisedActions(snapshot, inventory), { status: 'passed', expected: 3, matched: 3 })
  assert.equal(compareAdvertisedActions({ ...snapshot, value: { ...snapshot.value, truncated: true } }, inventory).status, 'partial')
  assert.equal(compareAdvertisedActions(snapshot, { ...inventory, unnamed: 1 }).code, 'UNNAMED_VISIBLE_ACTION')
  assert.equal(compareAdvertisedActions({ ...snapshot, value: { ...snapshot.value, controls: snapshot.value.controls.slice(0, 2) } },
    inventory).code, 'ACTION_NOT_ADVERTISED')
  assert.equal(compareAdvertisedActions({ ...snapshot, value: { ...snapshot.value,
    controls: [...snapshot.value.controls, { ref: 'r4', role: 'button', name: 'Covered page action',
      operations: ['click'], disabled: false }] } }, inventory).code, 'UNSCOPED_ADVERTISED_ACTION')
  assert.equal(compareAdvertisedActions({ ...snapshot, value: { ...snapshot.value,
    controls: snapshot.value.controls.map((control, index) => ({ ...control, ref: index ? control.ref : 'r2' })) } },
  inventory).code, 'INVALID_CONTROL_REF')
  assert.equal(compareAdvertisedActions({ ...snapshot, value: { ...snapshot.value,
    controls: snapshot.value.controls.map((control, index) => index === 0
      ? { ...control, operations: [] } : control) } }, inventory).code, 'ACTION_NOT_ADVERTISED')
  assert.equal(compareAdvertisedActions({ status: 'failed' }, inventory).code, 'PAGE_INSPECT_FAILED')
})
