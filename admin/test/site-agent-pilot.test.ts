import assert from 'node:assert/strict'
import test from 'node:test'
import type { SiteAgentChatInput } from '@nessie/schemas'
import type { SiteAgentResult } from '@nessie/site-agent-browser'
import { SITE_AGENT_ROUTE_TEMPLATES } from '../../packages/schemas/src/site-agent-routes'
import { collectDeclaredRouterPaths, toSamplePathname } from '../../scripts/lint-navigation-surfaces.mjs'
import { OUTSIDE_STACK_PATHS, matchSurface } from '../src/navigation/surfaces'
import { siteAgentPageAddress, siteAgentRouteTemplate } from '../src/navigation/site-agent-route'
import { siteAgentPageText, siteAgentRoundObservation } from '../src/lib/site-agent-page'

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

test('only the owned assistant mode is excluded from the host page observation address', () => {
  const page = new URL('https://app.example.test/admin/site-agents?queue=inbox#visible-section')
  const address = siteAgentPageAddress(page)
  for (const mode of ['help', 'chat', 'invalid']) {
    page.searchParams.set('assistant', mode)
    assert.equal(siteAgentPageAddress(page), address)
  }
  page.searchParams.delete('assistant')
  assert.equal(siteAgentPageAddress(page), address)
  for (const changed of ['?queue=later', '?queue=inbox&tab=details', '?queue=inbox&search=draft']) {
    const next = new URL(page)
    next.search = changed
    assert.notEqual(siteAgentPageAddress(next), address)
  }
  const next = new URL(page)
  next.hash = '#different-section'
  assert.notEqual(siteAgentPageAddress(next), address)
  next.hash = page.hash
  next.pathname = '/projects'
  assert.notEqual(siteAgentPageAddress(next), address)
  assert.notEqual(siteAgentPageAddress(new URL(page.pathname + page.search + page.hash, 'https://other.example.test')), address)
})

test('the next model round preserves the live refs returned by its explicit page_inspect', async () => {
  let revision = 0
  const registry = { inspect: async (): Promise<SiteAgentResult> => ({ status: 'observed',
    value: { controls: [{ ref: `r${++revision}`, name: 'Draft name' }] } }) }
  const signal = new AbortController().signal
  await siteAgentRoundObservation(registry, undefined, signal)
  const result = { name: 'page_inspect' as const, ...await registry.inspect() }
  const next = await siteAgentRoundObservation(registry, result, signal)
  assert.equal(next, result)
  assert.equal(revision, 2, 'A fresh inspection would retire the ref the model receives in lastToolResult')
  const controls = (next.value as { controls: { ref: string }[] }).controls
  assert.equal(controls[0]!.ref, `r${revision}`)
  await siteAgentRoundObservation(registry, { name: 'page_fill', status: 'dispatched' }, signal)
  assert.equal(revision, 3, 'A completed action still requires a fresh page observation')
})

test('failed, unsupported and unrelated results never replace a fresh abortable inspection', async () => {
  const signal = new AbortController().signal
  let calls = 0
  const registry = { inspect: async (received?: AbortSignal): Promise<SiteAgentResult> => {
    assert.equal(received, signal); calls++
    return { status: 'observed', value: { controls: [] } }
  } }
  const results: SiteAgentChatInput['result'][] = [undefined,
    ...(['failed', 'unsupported', 'outcome_unknown', 'dispatched'] as const)
      .map((status) => ({ name: 'page_inspect' as const, status })),
    { name: 'page_click', status: 'observed', value: { controls: [{ ref: 'unrelated-result' }] } }]
  for (const result of results) await siteAgentRoundObservation(registry, result, signal)
  assert.equal(calls, results.length)
})

test('observation reuse has no retained cache when the turn owner retires an epoch result', async () => {
  let calls = 0
  const registry = { inspect: async (): Promise<SiteAgentResult> => {
    calls++; return { status: 'observed', value: { controls: [{ ref: 'new-page-ref' }] } }
  } }
  const signal = new AbortController().signal
  const result = { name: 'page_inspect' as const, status: 'observed' as const,
    value: { controls: [{ ref: 'old-page-ref' }] } }
  await siteAgentRoundObservation(registry, result, signal)
  const next = await siteAgentRoundObservation(registry, undefined, signal)
  assert.equal(calls, 1)
  assert.deepEqual(next.value, { controls: [{ ref: 'new-page-ref' }] })
})
