import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { CdpClient } from '@nessie/browser-cloud'
import { BROWSER_CONTROL_TOOL_ID, BROWSER_TABS_TOOL_ID, sealSecret } from '@nessie/runtime'
import { CloudBrowserUnknownOutcomeError, sealSecureEntry } from '@nessie/browser-cloud'

import { refsFor, resolveBrowserElement, invalidateCommonBrowserReferences }
  from '../src/run/browser-cloud/observed-references.js'
import { cloudBrowserTool } from '../src/run/browser-cloud/browser-tools.js'
import { __testing, acquireCdp } from '../src/run/browser-cloud/session-pool.js'
import { TICKET_WORK_STANDING_WITHHELD_TOOL_IDS } from '../src/run/execute/ticket-work-standing-gate.js'
import { buildBrowserActApprovalHook } from '../src/run/browser-cloud/act-approval-gate.js'

/**
 * `browser_tabs` as the loop dispatches it, and the worker reconnecting to the
 * tab the agent selected (plan step 5). The tab rules themselves are proven
 * against Postgres in `packages/browser-cloud/test/tab-handles-postgres.test.ts`;
 * these pin the worker's wiring: the dispatcher owns the verb, it runs under
 * the session lock, a standing ticket run is withheld it, and a worker that
 * reconnects drives the selected tab — or says the first page is selected
 * once that tab is gone.
 */

const AUTH_SECRET = 'test-auth-secret-for-browser-tabs'
const ENCRYPTION_RING = {
  activeVersion: 'test-rotation',
  keys: { 'test-rotation': AUTH_SECRET },
  legacyKey: AUTH_SECRET,
} as const
// The pool reads this ring through `loadConfig()` at call time.
process.env.NESSIE_AUTH_SECRET = AUTH_SECRET
process.env.NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION = ENCRYPTION_RING.activeVersion
process.env.NESSIE_ENCRYPTION_KEY_RING = JSON.stringify(ENCRYPTION_RING.keys)
process.env.NESSIE_ENCRYPTION_LEGACY_KEY = AUTH_SECRET

const SESSION_ID = '44444444-4444-4444-8444-444444444444'
const RUN_ID = '55555555-5555-4555-8555-555555555555'
const CONNECT_URL = 'wss://connect.browserbase.com/tabs-under-test'

/** The session row, read the ways the pool, the verbs and the tab rules read it. */
const fakePrisma = (row: {
  selectedTargetId: string | null
  tabHandles: Record<string, string>
  originGate?: unknown
  sealedValues?: Uint8Array[]
  enteredCount?: number
}) => {
  const queries: string[] = []
  const updates: unknown[] = []
  const live = {
    id: SESSION_ID,
    sessionKind: 'team',
    browserbaseSessionId: 'bb-1',
    connectionId: 'conn-1',
    status: 'active',
    expiresAt: new Date(Date.now() + 60_000),
    controlledByUserId: null,
    authenticated: false,
    agentBrowser: null,
  }
  const cloudBrowserSession = {
    findFirst: async (args: { where: { id?: string } }) => args.where.id === SESSION_ID
      ? {
        status: 'active',
        expiresAt: live.expiresAt,
        originGate: row.originGate ?? null,
        selectedTargetId: row.selectedTargetId,
        browser: {
          connectCapabilityCiphertext: sealSecret(ENCRYPTION_RING, CONNECT_URL, 'browser.session-capability'),
          expiresAt: live.expiresAt,
        },
      }
      : null,
    // A run's live browsers; no other owner shares this one.
    findMany: async (args: { where: { runId?: string } }) => args.where.runId === RUN_ID ? [live] : [],
    findUnique: async () => ({ browserId: 'browser-1', selectedTargetId: row.selectedTargetId, tabHandles: row.tabHandles }),
    update: async (args: { data: { selectedTargetId?: string | null; tabHandles?: Record<string, string> } }) => {
      updates.push(args.data)
      if (args.data.tabHandles) row.tabHandles = args.data.tabHandles
      if (args.data.selectedTargetId !== undefined) row.selectedTargetId = args.data.selectedTargetId
      return {}
    },
    updateMany: async (args: { data: { selectedTargetId?: string | null } }) => {
      updates.push(args.data)
      if (args.data.selectedTargetId !== undefined) row.selectedTargetId = args.data.selectedTargetId
      return { count: 1 }
    },
  }
  const tx = {
    cloudBrowserSession,
    // Nothing was entered through a secure entry, so every verb's scrub reads no value.
    browserSecretFill: { count: async () => row.enteredCount ?? 0,
      findMany: async () => (row.sealedValues ?? []).map((sealedValue) => ({ sealedValue })) },
    $executeRaw: async (sql: { strings?: readonly string[] }) => {
      queries.push((sql.strings ?? []).join('?'))
      return 0
    },
    $queryRaw: async (sql: { strings?: readonly string[] }) => {
      queries.push((sql.strings ?? []).join('?'))
      return [{ id: SESSION_ID, browserId: 'browser-1' }]
    },
  }
  return {
    prisma: {
      ...tx,
      $transaction: async (drive: (client: typeof tx) => Promise<unknown>) => drive(tx),
    } as unknown as PrismaClient,
    queries,
    updates,
  }
}

/** A browser with these tabs; records which one the client attaches to. */
const fakeCdp = (pages: string[], options: {
  gone?: string
  call?: CdpClient['call']
  title?: string
  url?: string
} = {}) => {
  const attached: Array<string | undefined> = []
  let current: string | null = null
  const cdp: CdpClient = {
    call: options.call ?? (async () => ({})),
    pageSessionId: () => (current ? `session-${current}` : null),
    pageTargetId: () => current,
    attachToPage: async (targetId) => {
      attached.push(targetId)
      if (targetId && (targetId === options.gone || !pages.includes(targetId))) {
        throw new Error('That browser tab is no longer open.')
      }
      current = targetId ?? pages[0] ?? null
      return `session-${current}`
    },
    activatePage: async (targetId) => { current = targetId },
    targets: async () => pages.map((targetId) => ({ targetId, type: 'page', title: options.title ?? targetId,
      url: options.url ?? `https://${targetId}.example/` })),
    close: () => undefined,
    closed: new Promise<void>(() => undefined),
  }
  return { attached, cdp }
}

test('a reconnecting worker attaches to the selected tab, not the first page', async () => {
  __testing.pool.clear()
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-b', tabHandles: { 'tab-a': 'tab_aaaaaaaa', 'tab-b': 'tab_bbbbbbbb' } })
  const browser = fakeCdp(['tab-a', 'tab-b'])
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  assert.deepEqual(browser.attached, ['tab-b'])
})

test('a selected tab that is gone falls back to the first page and becomes the selection', async () => {
  __testing.pool.clear()
  const { prisma, updates } = fakePrisma({ selectedTargetId: 'tab-gone', tabHandles: { 'tab-a': 'tab_aaaaaaaa', 'tab-gone': 'tab_gggggggg' } })
  const browser = fakeCdp(['tab-a'], { gone: 'tab-gone' })
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  // The gone tab leaves the owner's map; the attach lands on its first tab
  // and records it as the selection.
  assert.deepEqual(browser.attached, ['tab-a'])
  assert.deepEqual(updates.at(-1), { selectedTargetId: 'tab-a' })
})

test('browser_tabs is the dispatcher’s, runs under the session lock and lists by handle', async () => {
  __testing.pool.clear()
  const { prisma, queries } = fakePrisma({ selectedTargetId: 'tab-a', tabHandles: { 'tab-a': 'tab_aaaaaaaa', 'tab-b': 'tab_bbbbbbbb' } })
  const browser = fakeCdp(['tab-a', 'tab-b'])
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  queries.length = 0

  const result = await cloudBrowserTool(BROWSER_TABS_TOOL_ID, { action: 'list' }, {
    agentId: 'agent',
    actorContext: { tenant: { organizationId: 'organization', teamId: 'team' } },
    channel: { id: 'channel', organizationId: 'organization' },
    cloudBrowser: { prisma, resolveSecret: async () => null },
    consumedSources: { add: () => undefined },
    run: { id: RUN_ID, threadId: 'thread' },
  } as never)

  assert.ok(result, 'the cloud browser dispatcher owns browser_tabs')
  assert.equal(result.success, true, result.output)
  const handles = result.output.match(/tab_[a-z0-9]{8}/g) ?? []
  assert.equal(handles.length, 2)
  assert.match(result.output, /\(selected\)\s+tab-a/)
  // The session row was locked before the tabs were read.
  assert.ok(queries.some((query) => /FOR UPDATE/.test(query)), queries.join(' | '))

  const refused = await cloudBrowserTool(BROWSER_TABS_TOOL_ID, { action: 'select', tab: 'not-a-handle' }, {
    agentId: 'agent',
    actorContext: { tenant: { organizationId: 'organization', teamId: 'team' } },
    channel: { id: 'channel', organizationId: 'organization' },
    cloudBrowser: { prisma, resolveSecret: async () => null },
    consumedSources: { add: () => undefined },
    run: { id: RUN_ID, threadId: 'thread' },
  } as never)
  assert.equal(refused?.success, false)
  assert.match(refused?.output ?? '', /handle from list/)
})

test('a standing ticket run is withheld browser_tabs like the other browser verbs', () => {
  assert.equal(TICKET_WORK_STANDING_WITHHELD_TOOL_IDS.has(BROWSER_TABS_TOOL_ID), true)
  assert.equal(TICKET_WORK_STANDING_WITHHELD_TOOL_IDS.has(BROWSER_CONTROL_TOOL_ID), true)
})

const commonContext = (prisma: PrismaClient) => ({
  agentId: 'agent', agent: { id: 'agent' },
  actorContext: { tenant: { organizationId: 'organization', teamId: 'team' } },
  channel: { id: 'channel', organizationId: 'organization' },
  cloudBrowser: { prisma, resolveSecret: async () => null },
  consumedSources: { add: () => undefined },
  run: { id: RUN_ID, threadId: 'thread' },
})
const responseOf = (output: string) => JSON.parse(output.split('\n').slice(1, -1).join('\n')) as {
  ok: boolean; value: { elements?: Array<{ ref: string }> }; error?: { code: string; message: string }
}

test('common cloud controls retain owned-tab handles, explicit selection, lock and stale-ref boundaries', async () => {
  __testing.pool.clear()
  const { prisma, queries } = fakePrisma({ selectedTargetId: 'tab-a',
    tabHandles: { 'tab-a': 'tab_aaaaaaaa', 'tab-b': 'tab_bbbbbbbb' } })
  const calls: string[] = []
  const browser = fakeCdp(['tab-a', 'tab-b', 'foreign-target'], { call: async (method) => {
    calls.push(method)
    if (method === 'Accessibility.getFullAXTree') return { nodes: [{ backendDOMNodeId: 42,
      role: { value: 'textbox' }, name: { value: 'Comment' } }] }
    if (method === 'Page.getNavigationHistory') return { currentIndex: 0,
      entries: [{ url: 'https://tab-a.example/', title: 'Page' }] }
    return {}
  } })
  const context = commonContext(prisma)
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  const control = (method: string, params: Record<string, unknown> = {}, tabId = 'tab_aaaaaaaa') =>
    cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, { request: { version: 1, method, params, tabId } }, context as never)
  const foreign = await control('tab.snapshot', {}, 'tab_foreign1')
  assert.equal(responseOf(foreign!.output).error?.code, 'TAB_NOT_FOUND')
  assert.ok(!foreign!.output.includes('foreign-target'))
  const notSelected = await control('tab.goto', { url: 'https://example.test' }, 'tab_bbbbbbbb')
  assert.equal(responseOf(notSelected!.output).error?.code, 'TAB_NOT_SELECTED')
  assert.ok(!calls.includes('Page.navigate'))
  const snapshot = await control('tab.snapshot')
  const ref = responseOf(snapshot!.output).value.elements![0]!.ref
  const typed = await control('tab.type', { ref, text: 'Čau 字' })
  assert.equal(typed?.success, true, typed?.output)
  const again = await control('tab.type', { ref, text: 'again' })
  assert.equal(responseOf(again!.output).error?.code, 'STALE_REF')
  assert.equal(calls.filter((method) => method === 'Input.insertText').length, 1)
  const selected = await control('tabs.select', {}, 'tab_bbbbbbbb')
  assert.equal(selected?.success, true, selected?.output)
  assert.deepEqual(browser.attached, ['tab-a'])
  assert.ok(queries.some((query) => /FOR UPDATE/.test(query)))
})

test('a common cloud gesture with an unknown result aborts without a retry', async () => {
  __testing.pool.clear()
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-a', tabHandles: { 'tab-a': 'tab_aaaaaaaa' } })
  let gestures = 0
  const browser = fakeCdp(['tab-a'], { call: async (method) => {
    if (method === 'Page.navigate') { gestures++; throw new Error('connection lost after dispatch') }
    return {}
  } })
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  await assert.rejects(cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, {
    request: { version: 1, method: 'tab.goto', tabId: 'tab_aaaaaaaa', params: { url: 'https://example.test' } },
  }, commonContext(prisma) as never)!, CloudBrowserUnknownOutcomeError)
  assert.equal(gestures, 1)
})

test('origin approval judges the common action’s selected owned tab after a tab switch', async () => {
  __testing.pool.clear()
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-b',
    tabHandles: { 'tab-a': 'tab_aaaaaaaa', 'tab-b': 'tab_bbbbbbbb' },
    originGate: { authenticatedOrigins: ['https://trusted.example'], touchedAuthenticated: true,
      currentUrl: 'https://trusted.example' } })
  const browser = fakeCdp(['tab-a', 'tab-b'], { call: async (method) => method === 'Page.getNavigationHistory'
    ? { currentIndex: 0, entries: [{ url: 'https://foreign.example/form' }] } : {} })
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  const hook = buildBrowserActApprovalHook(prisma, commonContext(prisma) as never)
  const args = (tabId: string) => ({ request: { version: 1, method: 'tab.type', tabId,
    params: { ref: 'opaque', text: 'private content' } } })
  const selected = await hook({ toolName: BROWSER_CONTROL_TOOL_ID, args: args('tab_bbbbbbbb') })
  assert.equal(selected?.escalate, true)
  assert.equal(selected && 'contextExtra' in selected ? selected.contextExtra?.targetOrigin : null, 'https://foreign.example')
  const other = await hook({ toolName: BROWSER_CONTROL_TOOL_ID, args: args('tab_aaaaaaaa') })
  assert.equal(other?.escalate, false, 'dispatch refuses a nonselected tab before a gesture')
})

test('common tab metadata masks secure-entry values before JSON escaping', async () => {
  __testing.pool.clear()
  const canary = 'Canary-"quoted\\value'
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-a', tabHandles: { 'tab-a': 'tab_aaaaaaaa' },
    sealedValues: [sealSecureEntry(ENCRYPTION_RING, canary).sealedValue] })
  const browser = fakeCdp(['tab-a'], { title: `Page ${canary}`, url: `https://example.test/${canary}` })
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  const context = commonContext(prisma)
  context.cloudBrowser = { ...context.cloudBrowser, encryptionSecret: ENCRYPTION_RING } as never
  const result = await cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, {
    request: { version: 1, method: 'tabs.list', params: {} },
  }, context as never)
  assert.equal(result?.success, true, result?.output)
  assert.ok(result!.output.includes('[secure entry]'))
  assert.ok(!result!.output.includes('Canary'))
  assert.equal(responseOf(result!.output).ok, true, 'the scrub keeps the JSON response parseable')
})


test('product extensions resolve common refs only on the owned selected tab and reject stale refs', async () => {
  __testing.pool.clear()
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-a',
    tabHandles: { 'tab-a': 'tab_aaaaaaaa', 'tab-b': 'tab_bbbbbbbb' } })
  const browser = fakeCdp(['tab-a', 'tab-b', 'foreign-tab'])
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  const snapshot = refsFor(browser.cdp).snapshot('tab_aaaaaaaa', {
    snapshotVersion: 1,
    url: 'https://example.test', title: '', nodes: [{ nodeId: 7, role: 'textbox', name: 'Password' }],
  }, {})
  const ref = snapshot.elements![0]!.ref
  const resolve = (args: Record<string, unknown>) => resolveBrowserElement(prisma as never, {
    cdp: browser.cdp, sessionId: SESSION_ID, args,
  })
  assert.equal(await resolve({ ref, tab: 'tab_aaaaaaaa' }), 7)
  await assert.rejects(resolve({ ref, tab: 'tab_bbbbbbbb' }), /Select your tab/u)
  await assert.rejects(resolve({ ref, tab: 'tab_foreignx' }), /Select your tab/u)
  assert.equal(await resolve({ ref }), 7, 'omitted tab uses the current owned selected tab')
  invalidateCommonBrowserReferences(browser.cdp)
  await assert.rejects(resolve({ ref }), /fresh snapshot/u)
})


test('common screenshot refuses a filled document before capture or persistence', async () => {
  __testing.pool.clear()
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-a',
    tabHandles: { 'tab-a': 'tab_aaaaaaaa' }, enteredCount: 1 })
  const captures: string[] = []
  const browser = fakeCdp(['tab-a'], { call: async (method) => {
    captures.push(method)
    return {}
  } })
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  const result = await cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, {
    request: { version: 1, method: 'tab.screenshot', tabId: 'tab_aaaaaaaa', params: {} },
  }, commonContext(prisma) as never)
  assert.equal(result?.success, false)
  assert.equal(responseOf(result!.output).error?.code, 'SECURE_ENTRY_DOCUMENT')
  assert.ok(!captures.includes('Page.captureScreenshot'))
})


test('common failures mask secure-entry values before JSON escaping', async () => {
  __testing.pool.clear()
  const canary = 'Canary-"quoted\\value'
  const { prisma } = fakePrisma({ selectedTargetId: 'tab-a', tabHandles: { 'tab-a': 'tab_aaaaaaaa' },
    sealedValues: [sealSecureEntry(ENCRYPTION_RING, canary).sealedValue] })
  const browser = fakeCdp(['tab-a'], { call: async (method) => {
    if (method === 'Accessibility.getFullAXTree') throw new Error(`Observation failed: ${canary}`)
    return {}
  } })
  await acquireCdp({ prisma, connect: async () => browser.cdp }, SESSION_ID)
  const context = commonContext(prisma)
  context.cloudBrowser = { ...context.cloudBrowser, encryptionSecret: ENCRYPTION_RING } as never
  const result = await cloudBrowserTool(BROWSER_CONTROL_TOOL_ID, {
    request: { version: 1, method: 'tab.snapshot', tabId: 'tab_aaaaaaaa', params: {} },
  }, context as never)
  assert.equal(result?.success, false)
  assert.ok(!result!.output.includes('Canary'))
  assert.ok(responseOf(result!.output).error?.message.includes('[secure entry]'))
})
