import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ADMIN_NAV,
  isAdminNavItemActive,
} from '../src/layouts/admin-shell/AdminSidebarNav.js'

const agentsGroup = ADMIN_NAV.find((group) => group.id === 'agents')
const agentsItem = agentsGroup?.items.find((item) => item.path === '/admin/agents')
const computersItem = ADMIN_NAV.find((group) => group.id === 'computers')?.items
  .find((item) => item.path === '/admin/computers')

test('Agents and Agent Store keep their content home, with no Designer item', () => {
  assert.ok(agentsGroup, 'agents group exists')
  assert.deepEqual(
    agentsGroup.items.map((item) => [item.path, item.label]),
    [
      ['/admin/agents', 'Agents'],
      ['/admin/site-agents', 'Site agents'],
      ['/admin/agent-store', 'Agent Store'],
    ],
  )
  assert.equal(agentsGroup.navigationMode, 'tabs')
  assert.deepEqual(ADMIN_NAV.slice(0, 3).map((group) => group.id), ['agents', 'workflows', 'computers'])
  assert.deepEqual(ADMIN_NAV.find((group) => group.id === 'workflows')?.items
    .map((item) => [item.path, item.label]), [['/admin/automations', 'Automations']])
  assert.deepEqual(
    ADMIN_NAV.find((group) => group.id === 'connections')?.items
      .filter((item) => item.path === '/admin/apps')
      .map((item) => [item.path, item.label]),
    [['/admin/apps', 'Apps']],
  )
  assert.deepEqual(
    ADMIN_NAV.find((group) => group.id === 'computers')?.items
      .map((item) => [item.path, item.label]),
    [['/admin/computers', 'Computers']],
  )
  assert.equal(
    agentsGroup.items.some((item) => item.path.includes('designer')),
    false,
    'no standalone Designer nav item',
  )
})

test('an agent, New agent and a mailbox keep "Agents" highlighted', () => {
  assert.ok(agentsItem, 'Agents item exists')
  for (const path of [
    '/admin/agents',
    '/admin/agents/new',
    '/admin/agents/agent-abc-123',
    '/admin/agents/agent-abc-123/mailbox',
  ]) {
    assert.equal(isAdminNavItemActive(agentsItem, path), true, `Agents active on ${path}`)
  }
})

test('sibling pages own their own routes (no double-highlight)', () => {
  // New agent lights up ONLY the Agents item.
  const others = agentsGroup!.items.filter((item) => item.path !== '/admin/agents')
  for (const item of others) {
    assert.equal(
      isAdminNavItemActive(item, '/admin/agents/new'),
      false,
      `${item.path} must not activate on New agent`,
    )
  }
  // And Agents does not steal a sibling's own route, nor a prefix look-alike.
  assert.equal(isAdminNavItemActive(agentsItem!, '/admin/automations'), false)
  assert.equal(isAdminNavItemActive(agentsItem!, '/admin/automations/triggers/t-1'), false)
  assert.equal(isAdminNavItemActive(agentsItem!, '/admin/computers/c-1'), false)
  assert.equal(isAdminNavItemActive(agentsItem!, '/admin/agentsX'), false)
})

test('new Admin destinations keep their content home active, including the legacy computers route', () => {
  assert.ok(computersItem, 'Computers item exists')
  const destinations = [
    ['/admin/site-agents/new', '/admin/site-agents'],
    ['/admin/site-agents/installation-1', '/admin/site-agents'],
    ['/admin/agent-store/example-agent', '/admin/agent-store'],
    ['/admin/agents/agent-1/publish', '/admin/agents'],
    ['/admin/computers/executor-1', '/admin/computers'],
    ['/admin/models/choices', '/admin/models'],
    ['/admin/models/profiles', '/admin/models'],
    ['/admin/advanced/agent-store-review/version-1', '/admin/advanced/agent-store-review'],
    ['/admin/advanced/agent-templates/researcher', '/admin/advanced/agent-templates'],
    ['/admin/advanced/agent-templates/researcher/agents/researcher', '/admin/advanced/agent-templates'],
  ] as const
  for (const [pathname, home] of destinations) {
    const item = ADMIN_NAV.flatMap((group) => group.items).find((candidate) => candidate.path === home)
    assert.ok(item, `home ${home} exists`)
    assert.equal(isAdminNavItemActive(item, pathname), true, `${home} active on ${pathname}`)
  }
  assert.equal(isAdminNavItemActive(computersItem, '/admin/personal/computers'), true)
  assert.equal(isAdminNavItemActive(computersItem, '/admin/personal/computers/executor-1'), true)
  assert.equal(isAdminNavItemActive(computersItem, '/admin/personal/computersX'), false)
})
