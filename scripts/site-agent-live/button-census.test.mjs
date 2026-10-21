import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTION_ROLES, classifyButtonCensusRequest, compareAdvertisedActions, isActionElement,
  isButtonCensusRouteAllowed, readRouteTemplates, routeSkipReason, routeTemplateForPath } from './button-census.mjs'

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
  assert.equal(isActionElement('div', 'generic'), false)
})

test('the live request guard allows reads and narrow session/page owners while blocking business writes', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  for (const method of ['GET', 'HEAD', 'OPTIONS']) assert.equal(classifyButtonCensusRequest(method, '/api/admin/people', id), 'read')
  assert.equal(classifyButtonCensusRequest('POST', '/api/auth/debug-login/redeem', null), 'auth_session')
  assert.equal(classifyButtonCensusRequest('POST', '/api/auth/refresh', null), 'auth_session')
  assert.equal(classifyButtonCensusRequest('POST', '/api/presence/heartbeat', null), 'presence_heartbeat')
  assert.equal(classifyButtonCensusRequest('POST', '/api/push-surfaces/heartbeat', null), 'push_surface_heartbeat')
  assert.equal(classifyButtonCensusRequest('POST', `/api/site-agent/embed/${id}/page`, id), 'page_sync')
  for (const path of ['/api/site-agent/embed/' + id + '/chat', '/api/site-agent/embed/' + id + '/procedures',
    '/api/auth/me/preferences', '/api/people/invite']) {
    assert.equal(classifyButtonCensusRequest('POST', path, id), 'blocked_write', path)
  }
  assert.equal(classifyButtonCensusRequest('POST', '/login', id, 'https://app.nessie.works',
    'https://app.nessie.works'), 'blocked_write')
  assert.equal(classifyButtonCensusRequest('POST', '/api/auth/refresh', id, 'https://api.example.test',
    'https://app.nessie.works'), 'blocked_write')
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
