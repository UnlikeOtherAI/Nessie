// From the repo root, with an exclusive, freshly migrated loopback DATABASE_URL
// whose database name begins nessie_support_, and a Chromium (CHROMIUM_PATH):
//   node admin/e2e/nessie-help/run.mjs
// Requires the installed workspace, generated Prisma client, built packages and
// the public guide at nessie.works.
//
// The helping hand as the person asking sees it
// (docs/standards/help-and-navigation.md and agent-memories.md, "How a person
// wants to be answered"): Jana asks how to add a colleague and gets the steps
// with a link; she says "take me there" and the window she wrote from goes to
// People while her other window stays; a program on the page finds the same
// help and opens a page. Then she asks for shorter answers, and a conversation
// she starts later already carries that wish.
// A scripted model stands in for inference, so this proves the tools, the
// surfaces and what reaches the model; `judgement.mjs` beside it asks a real one.
// Screenshots go to e2e/screenshots/nessie-help, or NESSIE_HELP_SCREENSHOTS.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { startCardModel } from '../chat-surface/card-conversation-model.mjs'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { isolateEnvironment, personalAssistant, post, signIn, startSupportStack, waitFor } from '../nessie-support/stack.mjs'

const SCREENSHOTS = process.env.NESSIE_HELP_SCREENSHOTS?.trim() || resolve(REPO_ROOT, 'e2e', 'screenshots', 'nessie-help')
const PREFERENCE = 'They want short answers: two sentences at most unless they ask for more.'
const CHANGED = 'They want detailed answers again.'
const LATER = 'Two weeks in July.'
// The memory block's own line: the standing instruction about wishes uses the same words.
const STATED = /how they want to be answered(?:\. Follow it|, so follow it)/i
const QUESTION = 'When is the office closed next summer?'

const tool = (name, args, id) => ({ toolCalls: [{ toolName: name, arguments: args, toolCallId: id }] })
const composer = (page) => page.locator('form.admin-compose:visible [contenteditable="true"]').last()
const shot = async (page, name) => {
  await mkdir(SCREENSHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SCREENSHOTS, name + '.png') })
}

// Vite reloads a page the first time it meets a dependency; wait until it stops.
const loads = new WeakMap()
const watchLoads = (page) => { loads.set(page, 0); page.on('load', () => loads.set(page, loads.get(page) + 1)) }
async function settled(page) {
  for (;;) {
    const before = loads.get(page)
    await delay(8_000)
    if (loads.get(page) === before) return
  }
}

async function say(page, prisma, threadId, text) {
  const sent = () => prisma.message.count({ where: { content: text, role: 'user', threadId } })
  const before = await sent()
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const editor = composer(page)
    await editor.waitFor({ timeout: 60_000 })
    await editor.click()
    await editor.press('ControlOrMeta+A')
    await editor.press('Backspace')
    await editor.pressSequentially(text)
    await editor.press('Enter')
    for (let waited = 0; waited < 20; waited += 1) {
      if (await sent() > before) return
      await delay(500)
    }
  }
  throw new Error('the composer would not send: ' + text)
}

/**
 * Runs one of the page's own tools as the page assistant does. They go to the
 * browser's registry only for a team that has the page assistant, so this asks
 * the page through the module that publishes them.
 */
const pageTool = (page, name, input) => page.evaluate(async ([tool, args]) => {
  const { createPageTools } = await import('/e2e/agent-triggers/page-tools.ts')
  const tools = createPageTools({ document, roots: () => [document.body], epoch: () => 'help',
    showHelp: () => {}, back: () => {} })
  try {
    const { value } = await tools.execute('page_inspect', {})
    const capability = value?.capabilities?.find((item) => item.name === tool)
    return capability ? await tools.execute('page_tool_execute', {
      ref: capability.ref, capabilityFingerprint: value.capabilityFingerprint, arguments: args }) : null
  } finally { tools.dispose() }
}, [name, input])

async function exercise(prisma, model, browser, seed) {
  const jana = await signIn(seed.jana, seed.home, seed.organizationId)
  const assistant = await personalAssistant(jana)
  const chat = `/channels/${assistant.channel.id}/threads/${assistant.thread.id}`
  const view = await openViewportContext(browser, { name: 'desktop', token: jana })
  const { page, errors } = await view.newPage()
  const { page: other } = await view.newPage()
  const goto = (target, path) => target.goto(ADMIN_URL + path, { waitUntil: 'domcontentloaded' })
  const pathOf = (target) => new URL(target.url()).pathname
  watchLoads(page)
  watchLoads(other)
  await goto(page, '/admin/people')
  await settled(page)
  await goto(page, chat)
  await settled(page)
  await goto(other, chat)
  await settled(other)

  // 1. "How do I add a colleague?": the agent reads the guide, not its memory, and links the page.
  const asked = model.begin('how', () => [
    tool('nessie_help', { query: 'add a colleague', language: 'en-US' }, 'help'),
    { text: 'Open [People](/admin/people), press **Invite people** and choose Invite by email. Would you like me to open the form?' },
  ])
  await page.bringToFront()
  await say(page, prisma, assistant.thread.id, 'How do I add a colleague?')
  const link = page.getByRole('link', { name: 'People', exact: true }).last()
  await link.waitFor({ timeout: 180_000 })
  const helped = await prisma.toolCall.findFirstOrThrow({ where: { toolName: 'nessie_help' } })
  assert.equal(helped.success, true)
  const heard = JSON.stringify(asked.at(-1))
  assert.match(heard, /people#invite-someone/, 'the guide’s own steps reached the model')
  assert.match(heard, /\/admin\/people/, 'and the page to open')
  await settled(page)
  assert.equal(pathOf(page), chat)
  assert.ok(heard.includes('/admin/people?invite=1'))
  await shot(page, '01-answer-with-link')

  // 2. The link is a way there by itself.
  await link.click()
  await page.waitForURL('**/admin/people', { timeout: 60_000 })
  await goto(page, chat)
  await settled(page)

  // 3. "Take me there": the window she wrote from goes, her other window stays.
  model.begin('take', () => [
    tool('nessie_open_page', { page: '/admin/people?invite=1' }, 'open'),
    { text: 'If you can invite people, the form opens in [People](/admin/people).' },
  ])
  await say(page, prisma, assistant.thread.id, 'Yes, open the invitation form please')
  await page.waitForURL('**/admin/people?invite=1', { timeout: 180_000 })
  await page.getByText('jana@example.test').first().waitFor({ timeout: 60_000 })
  // Jana has no invitation permission on this local team.
  assert.equal(await page.getByRole('dialog', { name: 'Invite people' }).count(), 0)
  await shot(page, '02-taken-to-people')
  await delay(3_000)
  assert.equal(pathOf(other), chat, 'her other window stays where it was')

  // 4. A program on the page has the same two verbs, on every screen.
  const answer = await waitFor('the page tools', () => pageTool(page, 'nessie_help', { query: 'dark mode' }), 60_000)
  assert.match(JSON.stringify(answer), /\/settings\/appearance/)
  await pageTool(page, 'nessie_open_page', { page: '/settings/appearance' })
  await page.waitForURL('**/settings/appearance', { timeout: 60_000 })
  const refused = await waitFor('the page tools', () => pageTool(page, 'nessie_open_page', { page: '/no/such/page' }), 60_000)
  assert.match(JSON.stringify(refused), /unknown_page/)
  assert.equal(pathOf(page), '/settings/appearance')
  await settled(page)
  await shot(page, '03-page-tool-opened-appearance')

  // 5. "Shorter answers from now on", and a conversation she starts later.
  model.begin('preference', () => [
    tool('memory_save', { content: PREFERENCE, kind: 'preference' }, 'save'),
    { text: 'Claro, más corto desde ahora.' },
  ])
  await goto(page, chat)
  await settled(page)
  await say(page, prisma, assistant.thread.id, 'Prefiero respuestas más cortas, por favor.')
  await page.getByText('Claro, más corto desde ahora.').first().waitFor({ timeout: 180_000 })
  const saved = await waitFor('the saved preference', () => prisma.thought.findFirst({ where: { content: PREFERENCE, deletedAt: null } }))
  assert.equal(saved.audienceType, 'user')
  await settled(page)
  await shot(page, '04-preference-saved')

  const startsAnother = async (name, wish) => {
    const carried = model.begin(name, () => [{ text: LATER }])
    const { conversation } = await post(`/api/v1/agents/${assistant.agent.id}/conversations`, jana,
      { channelId: assistant.channel.id, message: QUESTION })
    assert.notEqual(conversation.id, assistant.thread.id, 'a conversation of its own')
    await waitFor('the ' + name + ' answer', () => prisma.message.findFirst({
      where: { threadId: conversation.id, role: 'assistant', content: LATER } }))
    // Work that follows the turn before, such as filing what it said, may reach the model in between.
    const opening = carried.map((messages) => JSON.stringify(messages)).find((request) => request.includes(QUESTION))
    assert.ok(opening && STATED.test(opening) && opening.includes(wish), 'the wish opens the ' + name + ' turn: '
      + JSON.stringify(carried.map((messages) => messages.map(({ role, content }) => [role, String(content).slice(0, 160)]))))
    return opening
  }
  await startsAnother('later', PREFERENCE)

  // 6. She changes her mind: the new wish takes the place of the old one.
  model.begin('change', () => [
    tool('memory_save', { content: CHANGED, kind: 'preference', replaces: saved.id }, 'change'),
    { text: 'Vale, con más detalle desde ahora.' },
  ])
  await goto(page, chat)
  await settled(page)
  await say(page, prisma, assistant.thread.id, 'mejor cn mas detalle a partir de ahora')
  await page.getByText('Vale, con más detalle desde ahora.').first().waitFor({ timeout: 180_000 })
  assert.ok((await prisma.thought.findUniqueOrThrow({ where: { id: saved.id } })).deletedAt, 'the old wish no longer counts')
  await settled(page)
  await shot(page, '05-preference-changed')
  assert.ok(!(await startsAnother('after the change', CHANGED)).includes(PREFERENCE), 'only the new wish is told')

  assert.deepEqual(errors, [], 'the page raised no errors')
  await view.close()
}

isolateEnvironment(['CHROMIUM_PATH', 'NESSIE_HELP_SCREENSHOTS'])
const prisma = new PrismaClient()
let stack, admin, model, browser
try {
  model = await startCardModel()
  stack = await startSupportStack(prisma, { NESSIE_MODEL_BASE_URL: model.url + '/v1', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_EMBEDDING_BASE_URL: model.url + '/v1' })
  admin = await startAdmin({ reuseExisting: false, readyTimeoutMs: 420_000 })
  browser = await launchBrowser()
  await exercise(prisma, model, browser, stack.seed)
  console.log('Nessie help passed: steps with a link, taken to the page, page tools, and a lasting preference. Screenshots: '
    + SCREENSHOTS)
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stack?.stop()
  await model?.close()
  await prisma.$disconnect()
}
