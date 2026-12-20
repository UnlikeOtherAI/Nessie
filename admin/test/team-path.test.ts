import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { appDocumentPath, appRoutePath, configureTeamPath, teamPathSegment,
  tenantTeamQuery } from '../src/lib/team-path.js'
import { teamSwitchDestination } from '../src/lib/tenant-navigation.js'
import { QueryClient } from '@tanstack/react-query'
import { tenantHostKeys } from '../src/facades/team/keys.js'
import { clearPrivateSessionQueries } from '../src/providers/auth-session-query-reset.js'

test('a team switch preserves the router host lookup but clears private team admission', async () => {
  const client = new QueryClient()
  const host = tenantHostKeys.resolve('acme.nessie.test')
  const team = tenantHostKeys.team('acme.nessie.test', 'design')
  client.setQueryData(host, { kind: 'organisation' })
  client.setQueryData(team, { team: 'private-team' })
  await clearPrivateSessionQueries(client)
  assert.deepEqual(client.getQueryData(host), { kind: 'organisation' })
  assert.equal(client.getQueryData(team), undefined)
  client.clear()
})

test('a team path is a router basename, including a slug that is also an app route', () => {
  configureTeamPath('/projects')
  try {
    assert.equal(appDocumentPath('/projects/123?tab=docs#section'), '/projects/projects/123?tab=docs#section')
    assert.equal(appRoutePath('/projects/projects/123?tab=docs#section'), '/projects/123?tab=docs#section')
    assert.equal(appRoutePath('/projects'), '/')
    assert.equal(appRoutePath('/projects?tab=all#top'), '/?tab=all#top')
    assert.equal(appRoutePath('/projects-old/channels'), '/projects-old/channels')
    assert.equal(appDocumentPath('https://example.com/'), 'https://example.com/')
    assert.equal(appDocumentPath('//example.com/'), '//example.com/')
  } finally { configureTeamPath('/') }
  assert.equal(appDocumentPath('/channels'), '/channels')
})

test('tenant admission asks for the exact path team without interpreting screen names', () => {
  assert.equal(teamPathSegment('/'), null)
  assert.equal(teamPathSegment('/design/channels'), 'design')
  assert.equal(tenantTeamQuery('acme.nessie.test', 'projects'), '/api/hosts/team?host=acme.nessie.test&team=projects')
})

test('same-organisation switches change the document basename and preserve the destination screen', () => {
  const facts = { canonicalOrigin: 'https://nessie.test', currentHost: 'acme.nessie.test',
    currentHostIsTenant: true, currentHostServesApp: true, currentTeamPrefix: '/design',
    inNativeShell: false, landingPath: '/admin/billing?tab=credits', teamUrl: 'https://acme.nessie.test/sales' }
  assert.deepEqual(teamSwitchDestination(facts), {
    kind: 'document', href: 'https://acme.nessie.test/sales/admin/billing?tab=credits',
  })
  assert.deepEqual(teamSwitchDestination({ ...facts, teamUrl: 'https://acme.nessie.test/design' }), {
    kind: 'in-app', path: '/admin/billing?tab=credits',
  })
  assert.deepEqual(teamSwitchDestination({ ...facts, currentHostServesApp: false, currentTeamPrefix: '' }), {
    kind: 'document', href: 'https://acme.nessie.test/sales/admin/billing?tab=credits',
  })
})

test('in-app anchor links in headers and feature cards prefix the active team path', () => {
  const srcRoot = fileURLToPath(new URL('../src', import.meta.url))
  const read = (relative: string) => readFileSync(`${srcRoot}/${relative}`, 'utf8')
  assert.match(read('components/shared/ResponsivePageHeader.tsx'), /href=\{appDocumentPath\(action\.href\)\}/)
  assert.match(read('components/features/projects/kanban/TaskFieldsSection.tsx'), /href=\{appDocumentPath\(manageHref\)\}/)
  assert.match(read('components/features/channels/WorkflowPreviewCard.tsx'), /appDocumentPath\(`\/admin\/automations\/workflows\/designer\//)
  assert.match(read('components/features/channels/AgentActivityTimeline.tsx'), /appDocumentPath\(link\.href\)/)
  assert.match(read('pages/admin/PlatformSkillsPage.tsx'), /appDocumentPath\(`\$\{skillHome\}\/pages\//)
  configureTeamPath('/fullsend')
  try {
    assert.equal(appDocumentPath('/comms/fields/businesses?team=t1'), '/fullsend/comms/fields/businesses?team=t1')
    assert.equal(appDocumentPath('/comms/outreach?list=l1'), '/fullsend/comms/outreach?list=l1')
    assert.equal(appDocumentPath('/comms/customers?state=deleted'), '/fullsend/comms/customers?state=deleted')
  } finally { configureTeamPath('/') }
})
