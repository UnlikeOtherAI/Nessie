// What the real presence journey (`journey.mjs`) stands on: three people and an
// agent in one organisation, a document and a markdown file node with the
// headings the steps read, a scripted model, and the few readers every step
// asserts through. Nothing here is a stub — the people sign in through the
// session route, the pages are created through the routes a person's clicks
// call, and the agent runs through the API's own embedded worker.
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'

import { PrismaClient } from '@prisma/client'
import { createMockLlmServer, loadScenario, parseScenario } from '@nessie/mock-llm'

import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { seedAgent } from '../spreadsheets/lib/agent.mjs'
import { call, seedOrganisation, uploadFileNode } from '../spreadsheets/lib/seed.mjs'

export const PEOPLE = [
  { displayName: 'Dana Rivera', email: 'collab-journey-dana@example.com', password: 'collab-journey-dana-pw' },
  { displayName: 'Alex Chen', email: 'collab-journey-alex@example.com', password: 'collab-journey-alex-pw' },
  // In the organisation, outside the project that owns the space: refused
  // until a page is shared with her.
  {
    displayName: 'Mira Patel', email: 'collab-journey-mira@example.com', password: 'collab-journey-mira-pw',
    outsideProject: true,
  },
]
export const AGENT_NAME = 'Forecast Assistant'

const filler = (topic, count) => Array.from({ length: count }, (_, index) =>
  `${topic} note ${index + 1}: enough text that the section is taller than a screen, so where a reader `
  + 'stands in the document is a matter of where they scrolled and not of where the page happens to end.')

/** HTML, so the editor is the rich editor whose headings are elements a caret can sit under. */
const budgetBody = () => [
  ...filler('Overview', 4).map((text) => `<p>${text}</p>`),
  '<h2>Pricing</h2>',
  ...filler('Pricing', 8).map((text) => `<p>${text}</p>`),
  '<h2>Forecast</h2>',
  ...filler('Forecast', 12).map((text) => `<p>${text}</p>`),
].join('')

/** The file node `kb_document_edit` writes into: `## Forecast` then `Q3 grows.`. */
const forecastMarkdown = () => [
  '# Q3 forecast', '',
  ...filler('Overview', 3).flatMap((text) => [text, '']),
  '## Pricing', '',
  ...filler('Pricing', 6).flatMap((text) => [text, '']),
  '## Forecast', '',
  'Q3 grows.', '',
  ...filler('Forecast', 10).flatMap((text) => [text, '']),
].join('\n')

export const seedJourney = async (api) => {
  const seed = await seedOrganisation(api, { people: PEOPLE })
  const [dana, alex, mira] = seed.people
  seed.agent = await seedAgent(seed, {
    name: AGENT_NAME,
    toolPolicy: { kb_document_edit: true, kb_page_presence: true, kb_page_read: true },
  })
  const budget = await call(`/api/v1/knowledge/spaces/${seed.spaceId}/pages`, {
    body: { body: budgetBody(), kind: 'document', title: 'Q3 budget' },
    method: 'POST',
    token: seed.ownerToken,
  })
  const forecast = await uploadFileNode({
    bytes: Buffer.from(forecastMarkdown(), 'utf8'),
    filename: 'Q3 forecast.md',
    mime: 'text/markdown',
    spaceId: seed.spaceId,
    token: seed.ownerToken,
  })
  if (!forecast.id || !forecast.latestVersion?.id) throw new Error('Forecast upload returned no page or version ID')
  return {
    ...seed, alex, budgetId: budget.id, dana, mira,
    forecastId: forecast.id, forecastVersionId: forecast.latestVersion.id,
  }
}

/**
 * The scripted agent. The page and version IDs are only known after the seed,
 * so the server starts on the raw script and is pointed at the page later; the
 * last turn is held so the agent is visibly in the room between its edit and
 * the end of the run, which is the window the leave-on-run-end proof needs.
 */
export const startModel = async ({ holdLastTurnMs }) => {
  const raw = await loadScenario('collab-presence-agent')
  let current = raw
  const requests = []
  const server = await createMockLlmServer({
    mainScenarioResolver: ({ isMain, messages }) => {
      if (isMain) requests.push(messages)
      return current
    },
    scenario: raw,
  })
  return {
    close: () => server.close(),
    requests,
    url: `${server.url}/v1`,
    usePage: (pageId, versionId) => {
      const scripted = JSON.parse(JSON.stringify(raw).replaceAll('__PAGE__', pageId).replaceAll('__VERSION__', versionId))
      scripted.turns.at(-1).latencyMs = holdLastTurnMs
      current = parseScenario(scripted)
    },
  }
}

/** Dana asks the agent in a conversation of its own; the run acts for her. */
export const startAgentRun = async (seed, message) => {
  const started = await call(`/api/v1/agents/${seed.agent.id}/conversations`, {
    body: { channelId: seed.agent.channelId, message },
    method: 'POST',
    token: seed.dana.token,
  })
  return started.conversation?.id ?? started.thread?.id ?? started.id
}

const OPEN_RUN = new Set(['pending', 'running'])

export const runInThread = async (threadId) => {
  const prisma = new PrismaClient()
  try {
    return await prisma.run.findFirst({
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true },
      where: { threadId },
    })
  } finally {
    await prisma.$disconnect()
  }
}

export const isFinished = (run) => Boolean(run && !OPEN_RUN.has(run.status))

export const contextFor = async (browser, person, { phone = false } = {}) => {
  const context = await browser.newContext(phone
    ? { deviceScaleFactor: 2, hasTouch: true, isMobile: true, viewport: { height: 844, width: 390 } }
    : { deviceScaleFactor: 2, viewport: { height: 900, width: 1280 } })
  await context.addInitScript(([token]) => {
    window.localStorage.setItem('nessie.admin.token', token)
    window.localStorage.setItem('nessie.theme.choice', 'nessie')
    window.localStorage.setItem('nessie.theme.applied', 'nessie')
  }, [person.token])
  context.setDefaultTimeout(30_000)
  context.setDefaultNavigationTimeout(300_000)
  return context
}

/** A pane's presence posts, so a step can wait for the join that says its lane is open. */
export const recordPresencePosts = (page) => {
  const posts = []
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !/\/pages\/[^/]+\/presence$/.test(new URL(request.url()).pathname)) return
    try { posts.push(JSON.parse(request.postData() ?? '{}').frame) } catch { /* not ours */ }
  })
  return posts
}

export const openKnowledgePage = async (page, seed, pageId, ready) => {
  await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${seed.spaceId}?pageId=${pageId}`, {
    waitUntil: 'domcontentloaded',
  })
  await ready()
}

// A phone keeps a covered layer mounted, painted and inert under the one on
// top (navigation/overlay-layer.tsx); what a person reads is the top layer.
const ON_TOP = ':visible:not([inert] *)'
export const tileWhere = (page, filter = '') =>
  page.locator(`[data-testid="collab-presence-tile"]${filter}${ON_TOP}`)
export const tiles = (page) => tileWhere(page)
export const strips = (page) => page.locator(`[data-testid="collab-presence-strip"]${ON_TOP}`)
export const tileLabels = (page) =>
  tiles(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label') ?? ''))
export const marks = (page) => page.locator(`[data-testid="collab-presence-mark"]:not([inert] *)`)
export const markInfo = (page) => marks(page).evaluateAll((nodes) => nodes.map((node) => ({
  color: getComputedStyle(node.querySelector('.collab-presence-mark-bar')).backgroundColor,
  flash: node.getAttribute('data-flash') === 'true',
  title: node.getAttribute('title') ?? '',
})))
export const popover = (page) => page.getByTestId('collab-presence-popover')

export const rgb = (hex) => {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`
}

export const until = async (label, check, timeoutMs = 15_000) => {
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    last = await check()
    if (last) return last
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${label}`)
    await new Promise((done) => { setTimeout(done, 100) })
  }
}

/** The lane answers 404 to anybody refused the page's body; an open lane is an SSE 200. */
export const laneStatus = async (pageId, token) => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10_000)
  try {
    const response = await fetch(`${API_URL}/api/v1/knowledge/pages/${pageId}/live?clientId=${randomUUID()}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: controller.signal,
    })
    const status = response.status
    controller.abort()
    return status
  } finally {
    clearTimeout(timer)
  }
}

export const postFrame = async (pageId, token, location) => {
  const response = await fetch(`${API_URL}/api/v1/knowledge/pages/${pageId}/presence`, {
    body: JSON.stringify({
      frame: {
        clientId: randomUUID(),
        location: { anchor: null, resourceId: pageId, surface: 'document', ...location },
        reason: 'join',
        ts: new Date().toISOString(),
      },
    }),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    method: 'POST',
  })
  return { body: await response.text(), status: response.status }
}

export const evidencePath = (dir, name) => resolve(dir, `${name}.png`)
