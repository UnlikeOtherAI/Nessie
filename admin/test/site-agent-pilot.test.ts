import assert from 'node:assert/strict'
import test from 'node:test'
import { SITE_AGENT_ROUTE_TEMPLATES } from '../../packages/schemas/src/site-agent-routes'
import { collectDeclaredRouterPaths, toSamplePathname } from '../../scripts/lint-navigation-surfaces.mjs'
import { OUTSIDE_STACK_PATHS, matchSurface } from '../src/navigation/surfaces'
import { siteAgentRouteTemplate } from '../src/navigation/site-agent-route'
import { siteAgentPageText } from '../src/lib/site-agent-page'

test('every authenticated declared route has one approved procedure template and current-page adapter', () => {
  const paths: string[] = collectDeclaredRouterPaths()
  const authenticated = paths.filter((path) => path.startsWith('/') && !OUTSIDE_STACK_PATHS.includes(path))
  assert.ok(authenticated.length > 150)
  assert.deepEqual([...SITE_AGENT_ROUTE_TEMPLATES].sort(), [...authenticated].sort())
  for (const template of authenticated) {
    const sample = toSamplePathname(template)
    assert.ok(matchSurface(sample), template)
    assert.equal(siteAgentRouteTemplate(sample), template, template)
  }
  for (const path of ['/login', '/bootstrap', '/documents/secret-team/secret-page', '/unknown']) {
    assert.equal(siteAgentRouteTemplate(path), null)
  }
})

test('long page text retains complete actionable controls within the HTTP page budget', () => {
  const controls = Array.from({ length: 200 }, (_, index) => ({ ref: `r1-${index}`, role: 'button',
    name: `Control ${index} ${'x'.repeat(140)}`, disabled: false }))
  const result = siteAgentPageText({ text: 'Long page. '.repeat(4000), controls })
  assert.ok(result.length <= 20_000)
  const inventory = JSON.parse(result.split('\n\nPage:\n')[0]!.slice('Controls:\n'.length))
  assert.ok(inventory.controls.length > 0)
  assert.equal(inventory.controls[0].ref, 'r1-0')
  assert.equal(inventory.truncated, true)
  assert.ok(result.includes('Long page.'))
})
