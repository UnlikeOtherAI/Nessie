import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'
import { localCdpProviderFromEnv, sealSecureEntry, type CloudBrowserDeps } from '@nessie/browser-cloud'
import {
  BROWSER_ACT_TOOL_ID,
  BROWSER_CLOSE_TOOL_ID,
  BROWSER_DOWNLOAD_TOOL_ID,
  BROWSER_OBSERVE_TOOL_ID,
  BROWSER_OPEN_TOOL_ID,
  BROWSER_SECRET_FILL_TOOL_ID,
  BROWSER_SECRET_REQUEST_TOOL_ID,
  BROWSER_TABS_TOOL_ID,
} from '@nessie/runtime'
import { detectSecrets } from '@nessie/schemas'
import { createAgentRecord } from '@nessie/team-admin'

// The canary pages and the test's own Chrome, shared with the real-stack suite.
import { chromePath, readPage, startChrome } from '../../../admin/e2e/secure-entry/chrome.mjs'
import { startFixturePages } from '../../../admin/e2e/secure-entry/fixture-pages.mjs'
import { cloudBrowserTool } from '../../src/run/browser-cloud/browser-tools.js'
import { capabilitySealSecret, releaseCdp } from '../../src/run/browser-cloud/session-pool.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

/**
 * The canary proof at the worker's level
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md → "Proof"):
 * a real Chrome over CDP — the test-only provider in place of Browserbase —
 * four https pages the test serves, and the real browser verbs as the loop
 * dispatches them. On each page a canary is requested, entered by fill id,
 * read back from the page by the test, and then looked for in everything the
 * verbs hand a model: observations, tab lists, addresses, titles, refusals. A
 * fill against a text input and against another origin enters nothing and
 * says why; the document a value went into downloads nothing; the session's
 * release takes the entry with it; and no text or JSON column of the database
 * holds a canary afterwards.
 *
 * Needs `CHROMIUM_PATH`, OpenSSL on PATH and a database; skipped without
 * Chrome or a database, so CI — which has neither browser nor Chrome — skips it.
 */
const enabled = Boolean(process.env.DATABASE_URL) && Boolean(chromePath())
const sleep = (ms: number) => new Promise((done) => { setTimeout(done, ms) })

/**
 * `Canary-<uuid>`, drawn until the structural secret scanner (which every tool
 * result passes through) does not match it — about half of them have the
 * entropy it flags — so the scrub is the only thing between it and a model.
 */
const newCanary = (): string => {
  for (;;) {
    const value = `Canary-${randomUUID()}`
    if (detectSecrets(value).length === 0 && detectSecrets(`You typed: ${value}`).length === 0) return value
  }
}
const escapeForPattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')

const nodeIdFor = (output: string, role: string, name: string): number => {
  const match = output.match(new RegExp(`^\\s*(\\d+) · ${escapeForPattern(role)} · ${escapeForPattern(name)}(?: · .*)?$`, 'mu'))
  if (!match) throw new Error(`No ${role} "${name}" in:\n${output}`)
  return Number(match[1])
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID()
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `secure-entry-chrome-${suffix}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `secure-entry-chrome-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'owner', userId: owner.id } })
  const project = await prisma.project.create({ data: { name: `project-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `team-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  const agent = await createAgentRecord(prisma, {
    name: 'Scout', organizationId: organization.id, ownerUserId: owner.id, role: 'researcher',
    teamId: team.id, visibility: 'private',
  })
  const home = await prisma.channel.findUniqueOrThrow({
    where: { id: agent.homeChannelId! }, select: { dmKey: true, id: true, threads: { select: { id: true } } },
  })
  await prisma.cloudBrowserConnection.create({
    data: {
      apiKeyRef: `secret_browserbase_${suffix}`, createdByUserId: owner.id, organizationId: organization.id,
      projectId: 'company', scope: 'organization',
    },
  })
  const run = await prisma.run.create({ data: { agentId: agent.id, status: 'running', threadId: home.threads[0]!.id } })
  const cleanup = async () => {
    await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
  }
  return { agent, cleanup, home, organization, owner, project, run, team, threadId: home.threads[0]!.id }
}

const contextFor = (
  prisma: PrismaClient,
  s: Awaited<ReturnType<typeof seed>>,
  cloudBrowser: CloudBrowserDeps,
): BuiltinToolRuntimeContext => {
  const consumedSources = createConsumedSourceSink()
  const runContext = {
    agent: {
      agentKind: 'shared', effort: 'medium', executionMode: 'inference', id: s.agent.id, model: null, name: 'Scout',
      ownerUserId: s.owner.id, parentAgentId: null, provider: null, systemPrompt: null, visibility: 'private',
    },
    boundAgentIds: [],
    channel: {
      dmKey: s.home.dmKey, id: s.home.id, organizationId: s.organization.id, projectId: s.project.id,
      systemChannelType: null, teamId: s.team.id, visibility: 'private',
    },
    consumedSources,
    run: { createdAt: new Date(), id: s.run.id, replyPlacement: null, threadId: s.threadId },
    task: { id: randomUUID() },
  } as unknown as RunContext
  return {
    actorContext: {
      actionContext: { requestId: randomUUID() },
      actor: { actorId: s.owner.id, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: s.organization.id, teamId: s.team.id },
    },
    agentId: s.agent.id,
    agentIdentity: { ownerUserId: s.owner.id, visibility: 'private' },
    agentKind: 'shared',
    channel: { id: s.home.id, organizationId: s.organization.id, systemChannelType: null },
    cloudBrowser,
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: {
      id: s.run.id, interactive: true, messageId: randomUUID(), originatingUserId: s.owner.id, threadId: s.threadId,
    },
    runContext,
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

/**
 * Every text and JSON column holding any of `needles`: the generic scan over
 * the whole database. Only `bytea` is outside it, which is where the sealed
 * value lives.
 */
const columnsHolding = async (prisma: PrismaClient, needles: readonly string[]): Promise<string[]> => {
  const columns = await prisma.$queryRaw<Array<{ column_name: string; table_name: string }>>(Prisma.sql`
    SELECT c.table_name, c.column_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND c.data_type IN ('text', 'character varying', 'character', 'json', 'jsonb', 'ARRAY')`)
  const patterns = needles.map((needle) => `%${needle}%`)
  const found: string[] = []
  for (const { column_name: column, table_name: table } of columns) {
    const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
      `SELECT count(*)::bigint AS count FROM "${table}" WHERE "${column}"::text LIKE ANY($1::text[])`,
      patterns,
    )
    if (Number(rows[0]?.count ?? 0) > 0) found.push(`${table}.${column}`)
  }
  return found
}

test('the four canary pages: entered into the page, absent from everything a model reads', {
  skip: !enabled && 'needs DATABASE_URL and CHROMIUM_PATH',
  timeout: 300_000,
}, async (t) => {
  const prisma = new PrismaClient()
  const pages = await startFixturePages()
  const chrome = await startChrome()
  const s = await seed(prisma)
  // Each step on its own: a failure in one must not leave Chrome, the page
  // server or a pooled socket holding the process open.
  t.after(async () => {
    const sessions = await prisma.cloudBrowserSession.findMany({ where: { runId: s.run.id }, select: { id: true } })
      .catch(() => [])
    for (const session of sessions) releaseCdp(session.id)
    await chrome.stop().catch((error: unknown) => console.error('[secure-entry-chrome] Chrome did not stop', error))
    await pages.close().catch(() => undefined)
    await s.cleanup().catch((error: unknown) => console.error('[secure-entry-chrome] cleanup failed', error))
    await prisma.$disconnect().catch(() => undefined)
  })
  const ring = capabilitySealSecret()
  const cloudBrowser: CloudBrowserDeps = {
    encryptionSecret: ring,
    prisma,
    resolveSecret: async () => 'test-cdp-key',
    ...localCdpProviderFromEnv({ env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: chrome.endpoint }, mode: 'local' }),
  }
  const context = contextFor(prisma, s, cloudBrowser)
  const { localhost, loopback } = pages.origins
  const host = new URL(localhost).host
  const canaries: string[] = []
  /** Everything the verbs hand the model, kept for the end. */
  const seen: string[] = []
  const call = async (tool: string, args: Record<string, unknown>) => {
    const result = await cloudBrowserTool(tool, args, context)
    assert.ok(result, `${tool} is a cloud browser verb`)
    seen.push(result.output)
    return result
  }
  const observeUntil = async (accept: (output: string) => boolean, label: string): Promise<string> => {
    let last = ''
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const observed = await call(BROWSER_OBSERVE_TOOL_ID, {})
      last = observed.output
      if (observed.success && accept(observed.output)) return observed.output
      await sleep(250)
    }
    throw new Error(`The page never showed ${label}. The page server saw: ${pages.requests().join(', ')}.\n${last}`)
  }
  const passwordField = (output: string) => /· textbox · Password/u.test(output)

  /** Open the page, ask for the password, and answer the card the way the press does. */
  const askAndAnswer = async (path: string) => {
    const opened = await call(BROWSER_OPEN_TOOL_ID, { url: `${localhost}/${path}` })
    assert.equal(opened.success, true, `browser_open: ${opened.output}`)
    const observed = await observeUntil(passwordField, `the ${path} sign-in form`)
    const requested = await call(BROWSER_SECRET_REQUEST_TOOL_ID, {
      label: 'Fixture password', nodeId: nodeIdFor(observed, 'textbox', 'Password'),
    })
    assert.equal(requested.success, true, requested.output)
    const cardId = requested.pendingInput?.cardId
    assert.ok(cardId, 'the request parks the run on its card')
    const card = await prisma.agentCard.findUniqueOrThrow({ where: { id: cardId }, select: { spec: true } })
    assert.equal((card.spec as { title: string }).title, `Password for ${host}`)
    const store = await prisma.agentBrowser.findFirstOrThrow({
      where: { organizationId: s.organization.id, kind: 'personal' }, select: { id: true },
    })
    const canary = newCanary()
    canaries.push(canary)
    const sealed = sealSecureEntry(ring, canary)
    const entry = await prisma.browserSecretFill.create({
      data: {
        agentBrowserId: store.id, agentId: s.agent.id, cardId, expiresAt: new Date(Date.now() + 15 * 60_000),
        keyVersion: sealed.keyVersion, organizationId: s.organization.id, origin: localhost,
        requestedByUserId: s.owner.id, sealedValue: sealed.sealedValue,
      },
    })
    return { canary, entry, observed }
  }
  const fieldValue = (origin: string, path: string, id = 'password') =>
    readPage(chrome.endpoint, `${origin}/${path}`, `document.getElementById('${id}').value`)
  /**
   * One page's subtest. Its browser is closed however it ends, so each page is
   * measured on its own: with the scrub off, every page that leaks fails at its
   * own assertion rather than the first leak failing the rest at browser_open.
   */
  const onPage = (name: string, body: () => Promise<void>) => t.test(name, async () => {
    try {
      await body()
    } finally {
      await cloudBrowserTool(BROWSER_CLOSE_TOOL_ID, {}, context).catch(() => undefined)
    }
  })

  await onPage('plain: a text input and another origin take nothing; the password field takes it once', async () => {
    const { canary, entry, observed } = await askAndAnswer('plain')
    const intoText = await call(BROWSER_SECRET_FILL_TOOL_ID, {
      fillId: entry.id, nodeId: nodeIdFor(observed, 'textbox', 'Username'),
    })
    assert.match(intoText.output, /Only a password field takes a secure entry.*Nothing was entered\./u)
    assert.equal(await fieldValue(localhost, 'plain', 'username'), '')
    assert.equal(await fieldValue(localhost, 'plain'), '')

    await call(BROWSER_ACT_TOOL_ID, { action: 'navigate', url: `${loopback}/plain` })
    const foreign = await observeUntil((output) => output.includes(`url: ${loopback}/plain`) && passwordField(output), 'the other origin')
    const intoForeign = await call(BROWSER_SECRET_FILL_TOOL_ID, {
      fillId: entry.id, nodeId: nodeIdFor(foreign, 'textbox', 'Password'),
    })
    assert.match(intoForeign.output, new RegExp(`This tab is on ${escapeForPattern(new URL(loopback).host)}, not ${escapeForPattern(host)}`, 'u'))
    assert.equal(await fieldValue(loopback, 'plain'), '', 'nothing entered on the other origin')
    assert.equal((await prisma.browserSecretFill.findUniqueOrThrow({ where: { id: entry.id } })).attempts, 2)

    await call(BROWSER_ACT_TOOL_ID, { action: 'navigate', url: `${localhost}/plain` })
    const back = await observeUntil((output) => output.includes(`url: ${localhost}/plain`) && passwordField(output), 'the page again')
    const filled = await call(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: nodeIdFor(back, 'textbox', 'Password') })
    assert.equal(filled.output, `Entered into the password field on ${host}.`)
    assert.equal(await fieldValue(localhost, 'plain'), canary, 'the page holds exactly what was typed on the card')

    await call(BROWSER_OBSERVE_TOOL_ID, {})
    await call(BROWSER_TABS_TOOL_ID, { action: 'list' })
    const download = await call(BROWSER_DOWNLOAD_TOOL_ID, { nodeId: nodeIdFor(back, 'button', 'Sign in') })
    assert.match(download.output, /A password was entered into this page/u)
    const twice = await call(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: nodeIdFor(back, 'textbox', 'Password') })
    assert.match(twice.output, /already used/u)
    assert.equal(await fieldValue(localhost, 'plain'), canary, 'and only once')

    await call(BROWSER_CLOSE_TOOL_ID, {})
    assert.equal(await prisma.browserSecretFill.count({ where: { id: entry.id } }), 0, 'gone with its session')
  })

  await onPage('show: the field turned to text shows the value to the page, never to the model', async () => {
    const { canary, entry, observed } = await askAndAnswer('show')
    const filled = await call(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: nodeIdFor(observed, 'textbox', 'Password') })
    assert.equal(filled.success, true, filled.output)
    const shown = await call(BROWSER_ACT_TOOL_ID, { action: 'click', nodeId: nodeIdFor(observed, 'button', 'Show password') })
    assert.equal(shown.success, true, shown.output)
    assert.equal(await readPage(chrome.endpoint, `${localhost}/show`, "document.getElementById('password').type"), 'text')
    assert.equal(await fieldValue(localhost, 'show'), canary)
    const after = await observeUntil((output) => /textbox · Password · /u.test(output), 'the shown field')
    assert.equal(after.includes(canary), false, `the shown field leaked the canary to the model:\n${after}`)
    assert.match(after, /textbox · Password · \[secure entry\]/u, 'the clear field reads as a secure entry')
    await call(BROWSER_CLOSE_TOOL_ID, {})
  })

  await onPage('mirror: what the page copies into its text and title is masked', async () => {
    const { canary, entry, observed } = await askAndAnswer('mirror')
    const filled = await call(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: nodeIdFor(observed, 'textbox', 'Password') })
    assert.equal(filled.success, true, filled.output)
    assert.equal(await readPage(chrome.endpoint, `${localhost}/mirror`, "document.getElementById('mirror').textContent"),
      `You typed: ${canary}`)
    assert.equal(await readPage(chrome.endpoint, `${localhost}/mirror`, 'document.title'), `Mirror ${canary}`)
    const mirrored = await observeUntil((output) => /You typed: (?!nothing yet)/u.test(output), 'the mirrored text')
    assert.equal(mirrored.includes(canary), false, `the mirroring page leaked the canary to the model:\n${mirrored}`)
    assert.match(mirrored, /You typed: \[secure entry\]/u)
    assert.match(mirrored, /title: Mirror \[secure entry\]/u)
    const tabs = await call(BROWSER_TABS_TOOL_ID, { action: 'list' })
    assert.match(tabs.output, /Mirror \[secure entry\]/u)
    await call(BROWSER_CLOSE_TOOL_ID, {})
  })

  await onPage('get: the address carrying the value is masked, and is saved masked', async () => {
    const { canary, entry, observed } = await askAndAnswer('get')
    const filled = await call(BROWSER_SECRET_FILL_TOOL_ID, { fillId: entry.id, nodeId: nodeIdFor(observed, 'textbox', 'Password') })
    assert.equal(filled.success, true, filled.output)
    await call(BROWSER_ACT_TOOL_ID, { action: 'click', nodeId: nodeIdFor(observed, 'button', 'Sign in') })
    const landed = await observeUntil((output) => output.includes('/landing?'), 'the GET landing')
    assert.equal(landed.includes(canary), false, `the GET address leaked the canary to the model:\n${landed}`)
    assert.match(landed, /password=\[secure entry\]/u)
    assert.ok(pages.requests().some((line) => line.startsWith('GET /landing?') && line.includes(canary)),
      'the page received the value')
    const tabs = await call(BROWSER_TABS_TOOL_ID, { action: 'list' })
    assert.match(tabs.output, /password=\[secure entry\]/u)
    await call(BROWSER_CLOSE_TOOL_ID, {})
    const saved = await prisma.agentBrowserTab.findMany({
      where: { organizationId: s.organization.id }, select: { title: true, url: true },
    })
    assert.ok(saved.some((tab) => tab.url.includes('/landing?') && tab.url.includes('[secure entry]')),
      `the saved tab is masked: ${JSON.stringify(saved)}`)
  })

  // Everything the verbs handed back, every page's canary.
  assert.equal(canaries.length, 4)
  for (const canary of canaries) {
    const leaked = seen.filter((output) => output.includes(canary))
    assert.deepEqual(leaked, [], `${canary} reached a model-visible result`)
  }
  assert.deepEqual(await columnsHolding(prisma, canaries), [], 'a canary is stored in the database')
})
