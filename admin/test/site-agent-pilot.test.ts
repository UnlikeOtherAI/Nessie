import assert from 'node:assert/strict'
import test from 'node:test'
import { captureSiteAgentPublicationContext, type SiteAgentChatInput } from '@nessie/schemas'
import type { SiteAgentResult } from '@nessie/site-agent-browser'
import { SITE_AGENT_ROUTE_TEMPLATES } from '../../packages/schemas/src/site-agent-routes'
import { collectDeclaredRouterPaths, toSamplePathname } from '../../scripts/lint-navigation-surfaces.mjs'
import { OUTSIDE_STACK_PATHS, matchSurface } from '../src/navigation/surfaces'
import { publishScreenTitle, retireScreenTitle } from '../src/navigation/screen'
import { isPrivateFinanceSiteAgentRoute, siteAgentOffersRoute, siteAgentPageAddress, siteAgentPageTitle,
  siteAgentRouteTemplate } from '../src/navigation/site-agent-route'
import { siteAgentPageEvidence, siteAgentPageText, siteAgentRoundObservation } from '../src/lib/site-agent-page'
import { appendSiteAgentProgress, appendSiteAgentReply, retireSiteAgentConversation,
  splitSiteAgentScreenshotResult } from '../src/lib/site-agent-turn'

/**
 * Declared routes deliberately outside the page assistant's reach, each with its
 * reason. They have no procedure template, and the host offers no doorway, no
 * rail and no page roots on them (`siteAgentOffersRoute`).
 */
const EXCLUDED_ROUTES: Record<string, string> = {
  '/admin/advanced/safeguarding':
    "Safeguarding cases name a supervised member's reason line; no model reads a case through the page.",
  '/admin/advanced/safeguarding/:caseId':
    "A safeguarding case shows a supervised member's conversation word for word.",
  '/admin/people/:userId/conversations':
    "The supervisors' reader shows a supervised member's conversations, read-only, to their supervisors alone.",
  '/channels/threads': 'It only forwards to /channels/inbox/threads, which has its own procedure template.',
}

test('every authenticated declared route has one approved procedure template and current-page adapter', () => {
  const paths: string[] = collectDeclaredRouterPaths()
  // The family frame has no Help rail, so its routes (all under /family) have no
  // procedure identity; a section adds screens without touching this allowlist.
  const family = paths.filter((path) => path === '/family' || path.startsWith('/family/'))
  assert.ok(family.length >= 10)
  for (const path of family) assert.equal(siteAgentRouteTemplate(toSamplePathname(path)), null, path)
  const excluded = Object.keys(EXCLUDED_ROUTES)
  for (const path of excluded) assert.ok(paths.includes(path), `${path} is excluded but no longer declared`)
  const authenticated = paths.filter((path) => path.startsWith('/') && !OUTSIDE_STACK_PATHS.includes(path)
    && !family.includes(path) && !excluded.includes(path))
  assert.ok(authenticated.length > 150)
  const standaloneAuthenticated = ['/documents/:spaceId/:pageId']
  assert.deepEqual([...SITE_AGENT_ROUTE_TEMPLATES].sort(), [...authenticated, ...standaloneAuthenticated].sort())
  for (const template of [...authenticated, ...standaloneAuthenticated]) {
    const sample = toSamplePathname(template)
    if (!standaloneAuthenticated.includes(template)) assert.ok(matchSurface(sample), template)
    assert.equal(siteAgentRouteTemplate(sample), template, template)
  }
  for (const path of ['/login', '/bootstrap', '/newsletter/subscribe/public-form', '/unknown']) {
    assert.equal(siteAgentRouteTemplate(path), null)
  }
  assert.equal(siteAgentRouteTemplate('/documents/secret-team/secret-page'), '/documents/:spaceId/:pageId',
    'A standalone window gets only its parameter-free route identity')
})

test('the page assistant cannot be opened on the supervision readers', () => {
  for (const [path, reason] of Object.entries(EXCLUDED_ROUTES)) {
    assert.ok(reason.length > 20, `${path} names why it is excluded`)
    const sample = toSamplePathname(path)
    assert.ok(matchSurface(sample), path)
    assert.equal(siteAgentRouteTemplate(sample), null, path)
    assert.equal(siteAgentOffersRoute(sample), false, path)
  }
  for (const pathname of ['/admin/advanced/safeguarding', '/admin/advanced/safeguarding/case-1',
    '/admin/people/user-1/conversations']) assert.equal(siteAgentOffersRoute(pathname), false, pathname)
  // Their neighbours keep the assistant.
  assert.equal(siteAgentOffersRoute('/admin/people'), true)
  assert.equal(siteAgentOffersRoute('/admin/advanced/health'), true)
})

test('client Task procedure identities contain no saved task or CRM reference', () => {
  assert.equal(siteAgentRouteTemplate('/comms/tasks'), '/comms/tasks')
  assert.equal(siteAgentRouteTemplate('/comms/tasks/private-task-reference'), '/comms/tasks/:taskId')
  assert.equal(siteAgentRouteTemplate('/comms/tasks/new'), '/comms/tasks/:taskId')
})

test('transport evidence reports omitted controls instead of advertising a complete scan', () => {
  const controls = Array.from({ length: 200 }, (_, index) => ({ ref: `r-${index}`, role: 'button',
    name: `Visible control ${index} ${'detail '.repeat(20)}`, disabled: false }))
  const full = { controls, text: 'Current page text. '.repeat(2000) }
  const evidence = siteAgentPageEvidence(full)
  assert.equal(evidence.controlsTruncated, true)
  assert.ok(evidence.text.length <= 20_000)
  const inventory = JSON.parse(evidence.text.split('\n\nPage:\n')[0].slice('Controls:\n'.length))
  assert.equal(inventory.truncated, true)
  assert.ok(inventory.controls.length > 0 && inventory.controls.length < controls.length)
  assert.equal(full.controls.length, 200, 'Projection must not mutate the browser observation')
  assert.equal(siteAgentPageEvidence({ controls: controls.slice(0, 2), text: 'Short page.' }).controlsTruncated, false)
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

test('a screenshot is displayed in the browser UI while only bounded metadata reaches inference', () => {
  const dataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(120)
  const split = splitSiteAgentScreenshotResult({ name: 'page_screenshot', status: 'observed',
    value: { mime: 'image/jpeg', dataUrl, width: 1280, height: 900 } })
  assert.deepEqual(split.preview, { dataUrl, width: 1280, height: 900 })
  assert.deepEqual(split.result, { name: 'page_screenshot', status: 'observed',
    value: { mime: 'image/jpeg', width: 1280, height: 900, pixelsAvailableToAssistant: false, shownInChat: true } })
  assert.equal(JSON.stringify(split.result).includes(dataUrl), false)
  const invalid = splitSiteAgentScreenshotResult({ name: 'page_screenshot', status: 'observed',
    value: { mime: 'image/jpeg', dataUrl: dataUrl + 'A'.repeat(70_000), width: 1280, height: 900 } })
  assert.equal(invalid.preview, null)
  assert.deepEqual(invalid.result, { name: 'page_screenshot', status: 'unsupported', error: 'screenshot_unavailable' })
  const invalidFailure = splitSiteAgentScreenshotResult({ name: 'page_screenshot', status: 'failed',
    value: { dataUrl, width: 1280, height: 900 }, error: dataUrl })
  assert.deepEqual(invalidFailure.result, { name: 'page_screenshot', status: 'failed' })
  assert.equal(JSON.stringify(invalidFailure.result).includes(dataUrl), false)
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

test('human follow-up details survive navigation without prior-page assistant facts', () => {
  for (const content of ['Open its details, change the draft, and return to the list.',
    'otevři detail, změň návrh a pak zpátky na seznam pls', 'opn detials, edit draft n bak to list']) {
    const goal = { role: 'user' as const, content }
    const messages: SiteAgentChatInput['messages'] = [
      { role: 'user', content: 'An earlier, unrelated task.' }, goal,
      { role: 'assistant', content: 'PRIVATE customer page fact and stale ref r-old.' },
    ]
    retireSiteAgentConversation(messages, goal)
    assert.deepEqual(messages, [{ role: 'user', content: 'An earlier, unrelated task.' }, goal])
    assert.equal(JSON.stringify(messages).includes('PRIVATE'), false)
    assert.equal(JSON.stringify(messages).includes('r-old'), false)
  }
})

test('same-goal progress keeps bounded structural receipts and excludes private tool payloads', () => {
  const action = { fromRouteTemplate: '/admin/site-agents',
    toRouteTemplate: '/admin/site-agents/:installationId', action: 'page_click' as const,
    status: 'dispatched' as const, ref: 'private-record-ref', value: 'Private field value',
    url: '/admin/site-agents/concrete-private-id', reply: 'Private page-derived plan.' }
  let progress = appendSiteAgentProgress([], action)
  assert.deepEqual(progress, [{ fromRouteTemplate: action.fromRouteTemplate, toRouteTemplate: action.toRouteTemplate,
    action: 'page_click', status: 'dispatched' }])
  action.toRouteTemplate = '/admin/agents'
  assert.equal(progress[0]!.toRouteTemplate, '/admin/site-agents/:installationId')
  for (let index = 0; index < 30; index++) progress = appendSiteAgentProgress(progress, {
    fromRouteTemplate: '/admin/site-agents/:installationId', toRouteTemplate: '/admin/site-agents',
    action: 'page_back', status: 'outcome_unknown',
  })
  assert.equal(progress.length, 24)
  assert.ok(progress.every((step) => step.status === 'outcome_unknown'))
  assert.equal(JSON.stringify(progress).includes('private'), false)
})

test('a long navigation journey retains the newest human goal within the wire message limit', () => {
  const first = { role: 'user' as const, content: 'Invite a colleague; I will supply the address.' }
  const goal = { role: 'user' as const, content: 'Use colleague@example.test.' }
  const messages: SiteAgentChatInput['messages'] = [first, goal]
  for (let index = 0; index < 30; index++) appendSiteAgentReply(messages, {
    role: 'assistant', content: `Current-page reply ${index}`,
  })
  assert.equal(messages.length, 20)
  assert.equal(messages[0], first)
  assert.equal(messages[1], goal)
  assert.equal(messages.at(-1)!.content, 'Current-page reply 29')
  assert.equal(messages.filter((message) => message.role === 'assistant').length, 18)
})

test('publication retains exactly the sent current-page context, independent of later replies and navigation', () => {
  const goal = { role: 'user' as const, content: 'navrhni postup pro soukromou hodnotu Květinka pls' }
  const messages: SiteAgentChatInput['messages'] = [goal,
    { role: 'assistant', content: 'Private current-page assistant observation.' }]
  const result = { name: 'page_tool_execute' as const, status: 'dispatched' as const,
    value: { text: 'Private semantic reader value.', labels: ['Customer-specific label'] } }
  const sent = captureSiteAgentPublicationContext({ messages, result })
  appendSiteAgentReply(messages, { role: 'assistant', content: 'Proposal generated after this request.' })
  result.value.labels.push('Later unrelated value')
  assert.equal(sent.messages.length, 2)
  assert.equal(sent.messages[0]!.role, 'user')
  assert.equal(sent.messages[1]!.role, 'assistant')
  assert.deepEqual((sent.result!.value as { labels: string[] }).labels, ['Customer-specific label'])
  assert.equal(JSON.stringify(sent).includes('Proposal generated'), false)
  retireSiteAgentConversation(messages, goal)
  const next = captureSiteAgentPublicationContext({ messages })
  assert.deepEqual(next, { messages: [goal], result: null })
  assert.equal(JSON.stringify(next).includes('Private current-page'), false)
  assert.equal(JSON.stringify(next).includes('Private semantic'), false)
})

test('specific Finance procedures outrank its refusal splat without exposing route values', () => {
  assert.equal(siteAgentRouteTemplate('/finance/live/clients'), '/finance/live/clients')
  assert.equal(siteAgentRouteTemplate('/finance/live/clients/deepcrm/team/binding/object/record'),
    '/finance/live/clients/:provider/:teamId/:bindingId/:objectId/:recordId')
  for (const [pathname, template] of [
    ['/finance/live', '/finance/live'],
    ['/finance/live/cash/receipts/private-cash%2Frecord', '/finance/live/cash/:cashArea/:cashRecordId'],
    ['/finance/live/general-ledger', '/finance/live/general-ledger'],
    ['/finance/live/general-ledger/sources', '/finance/live/general-ledger/:ledgerArea'],
    ['/finance/live/general-ledger/accounts/new', '/finance/live/general-ledger/accounts/new'],
    ['/finance/live/general-ledger/journals/private-journal', '/finance/live/general-ledger/journals/:journalId'],
    ['/finance/live/issuer', '/finance/live/issuer'],
    ['/finance/live/invoices/private-invoice-number', '/finance/live/invoices/:documentId'],
    ['/finance/live/credits/private-credit-number', '/finance/live/credits/:documentId'],
    ['/finance/live/settlements/private-settlement-number', '/finance/live/settlements/:settlementId'],
    ['/finance/live/invoices/preparations', '/finance/live/invoices/preparations'],
    ['/finance/live/credits/preparations', '/finance/live/credits/preparations'],
    ['/finance/live/invoices/preparations/private-invoice-preparation', '/finance/live/invoices/preparations/:preparationId'],
    ['/finance/live/credits/preparations/private-credit-preparation', '/finance/live/credits/preparations/:preparationId'],
  ] as const) {
    assert.equal(siteAgentRouteTemplate(pathname), template)
    assert.equal(siteAgentOffersRoute(pathname), true)
  }
  assert.equal(siteAgentRouteTemplate('/finance/live/unknown'), '/finance/live/*')
  assert.equal(siteAgentRouteTemplate('/finance/overview'), null)
  assert.equal(siteAgentRouteTemplate('/admin/site-agents/new'), '/admin/site-agents/new')
})

test('live Finance sends a neutral localized title while non-Finance routes keep their page title', () => {
  for (const path of ['/finance', '/finance/live', '/finance/live/invoices/:documentId',
    '/finance/live/invoices/preparations/:preparationId', '/finance/live/*', '/finance/live/cash/:cashArea']) {
    assert.equal(isPrivateFinanceSiteAgentRoute(path), true)
    assert.equal(siteAgentPageTitle(path, 'Finanzen', 'Invoice private-number'), 'Finanzen')
  }
  for (const path of ['/finance/unknown', '/projects', '/comms']) {
    assert.equal(isPrivateFinanceSiteAgentRoute(path), false)
    assert.equal(siteAgentPageTitle(path, 'Finanzen', 'Public title'), 'Public title')
  }
})

test('assistant metadata uses the title published for its current pathname', () => {
  const finance = '/finance/live/invoices/private-number'
  publishScreenTitle(finance, 'Invoice private-number')
  publishScreenTitle('/projects', 'Projects')
  try {
    assert.equal(siteAgentPageTitle(finance, 'Finance'), 'Finance')
    assert.equal(siteAgentPageTitle('/projects', 'Finance'), 'Projects · Nessie')
    assert.equal(siteAgentPageTitle('/projects/directory', 'Finance'), 'Nessie')
  } finally {
    retireScreenTitle(finance, 'Invoice private-number')
    retireScreenTitle('/projects', 'Projects')
  }
})
