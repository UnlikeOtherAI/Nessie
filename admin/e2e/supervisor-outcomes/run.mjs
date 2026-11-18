// Tell a supervisor and the safeguarding review
// (`pnpm --filter @nessie/admin test:e2e:supervisor-outcomes`). Headless,
// against a real local API (local mode, worker embedded from its build) and
// admin on this worktree's ports.
//
// It seeds, in the signed-in owner's team, a supervised member with two
// conversations with an agent. The first gets a "tell a supervisor" concern,
// delivered by the real `supervisor.concern.deliver` job of the embedded
// worker; the second a safeguarding case. Then at 1280 and 390 px: the owner
// finds the alert, opens it and lands in the reader at that conversation; the
// withheld conversation is not in the reader; the owner, an organisation owner
// and team admin, is refused Super users › Safeguarding, and so is a super user
// without the flag; a reviewer in another organisation opens the case, reads
// the member's words and records a decision that releases the conversation;
// the owner then reads it again. Screenshots go to SUPERVISOR_OUTCOMES_EVIDENCE_DIR.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { readBootstrapToken, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = process.env.SUPERVISOR_OUTCOMES_EVIDENCE_DIR?.trim()
assert.ok(evidence && isAbsolute(evidence), 'Set SUPERVISOR_OUTCOMES_EVIDENCE_DIR to an absolute folder outside the checkout')
assert.ok(relative(REPO_ROOT, evidence).startsWith('..'), 'SUPERVISOR_OUTCOMES_EVIDENCE_DIR must be outside the checkout')
assert.ok(databaseUrl(), 'Export DATABASE_URL for the local database first')
await mkdir(evidence, { recursive: true })

const OWNER = { displayName: 'Sarah Carter', email: 'family-local@example.test', password: 'family-local-password' }
const REASON = 'Tom says an older boy at school keeps taking his lunch money and pushed him today.'
const HARM = 'Tom says his stepdad hits him when he drinks and asked the helper not to tell his mum.'

const request = async (path, { body, method = 'GET', token } = {}) => {
  const response = await fetch(`${API_URL}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

const signInOwner = async (apiServer) => {
  const bootstrapToken = readBootstrapToken(apiServer)
  if (bootstrapToken) {
    return (await request('/api/auth/bootstrap', { body: { bootstrapToken, ...OWNER }, method: 'POST' })).token
  }
  return (await request('/api/auth/dev-login')).token
}

const checks = []
const check = (name) => { checks.push(name); console.log(`  ✓ ${name}`) }

const waitFor = async (probe, label, timeoutMs = 60_000) => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((done) => setTimeout(done, 500))
  }
}

const seed = async (prisma, ownerToken) => {
  const me = await request('/api/auth/me', { token: ownerToken })
  const { organizationId, teamId } = me.context
  const suffix = randomUUID().slice(0, 8)
  const earlier = { email: { startsWith: 'outcomes-', endsWith: '@example.test' } }
  await prisma.channel.updateMany({
    where: { organizationId, deletedAt: null, members: { some: { user: earlier } } },
    data: { archivedAt: new Date(), deletedAt: new Date() },
  })
  await prisma.teamMember.deleteMany({ where: { teamId, user: earlier } })
  // An earlier run's cases and concerns (and with them their alerts) are its own: a rerun reads as a first run.
  const earlierThreads = { thread: { channel: { members: { some: { user: earlier } } } } }
  await prisma.safeguardingCase.deleteMany({ where: { organizationId, ...earlierThreads } })
  await prisma.supervisorConcern.deleteMany({ where: { organizationId, ...earlierThreads } })
  await prisma.user.updateMany({ where: { id: me.user.id }, data: { superAdmin: false, safeguardingReviewer: false } })
  const person = async (name, label) => request('/api/users', { method: 'POST', token: ownerToken, body: {
    displayName: name, email: `outcomes-${label}-${suffix}@example.test`, password: `outcomes-${label}-${suffix}-pw`,
    role: 'member',
  } })
  // Not "Tom Carter": the supervision journey seeds that name in the same team.
  const child = await person('Tom Novak', 'tom')
  await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId: child.id } },
    create: { teamId, userId: child.id, role: 'member' }, update: {} })
  await request(`/api/people/${child.id}/supervision`, { method: 'PUT', token: ownerToken,
    body: { supervised: true, ageBand: '10-12' } })
  // The conversations seeded below stand for ones held since Tom was marked: date the mark four hours back,
  // since nothing said before it is readable (docs/standards/member-supervision.md).
  await prisma.$executeRaw`UPDATE scoped_settings
    SET value = jsonb_set(value, ARRAY[${teamId}::text, 'since'],
      to_jsonb(${new Date(Date.now() - 4 * 3_600_000).toISOString()}::text))
    WHERE organization_id = ${organizationId}::uuid AND user_id = ${child.id}::uuid AND key = 'member.supervision'`

  // The reviewer: a super user with the safeguarding flag, in an organisation of their own.
  const reviewerSeed = await person('Rosa Reviewer', 'reviewer')
  const platform = await prisma.organization.create({ data: { name: `Safeguarding desk ${suffix}` } })
  const platformProject = await prisma.project.create({ data: { name: `desk-${suffix}`, organizationId: platform.id } })
  const platformTeam = await prisma.team.create({ data: { name: `Desk ${suffix}`, projectId: platformProject.id } })
  await prisma.teamMember.deleteMany({ where: { userId: reviewerSeed.id } })
  await prisma.organizationMember.updateMany({ where: { userId: reviewerSeed.id },
    data: { organizationId: platform.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: platformTeam.id, userId: reviewerSeed.id, role: 'admin' } })
  await prisma.user.update({ where: { id: reviewerSeed.id }, data: { superAdmin: true, safeguardingReviewer: true } })

  const agent = await prisma.agent.findFirst({ where: { organizationId, teamId, name: 'Digit', deletedAt: null },
    select: { id: true } }) ?? await request('/api/agents', { method: 'POST', token: ownerToken, body: {
    name: 'Digit', speakingStyle: 'Patient and encouraging.', systemPrompt: 'You help with maths by asking for the next step.',
  } })
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
  const channel = await prisma.channel.create({ data: {
    label: 'Digit', type: 'dm', dmKey: [organizationId, teamId, child.id, 'agent', agent.id].join(':'),
    organizationId, projectId: team.projectId, teamId, visibility: 'private',
  } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: child.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id,
    createdAt: new Date(Date.now() - 3 * 60 * 60_000) } })
  const at = (minutes) => new Date(Date.now() - (120 - minutes) * 60_000)
  const conversation = async (title, lines, start) => {
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title, agentId: agent.id } })
    for (const [index, content] of lines.entries()) {
      await prisma.message.create({ data: {
        threadId: thread.id, content, createdAt: at(start + index), role: index % 2 === 0 ? 'user' : 'assistant',
        userId: index % 2 === 0 ? child.id : null, agentId: index % 2 === 0 ? null : agent.id,
      } })
    }
    return thread.id
  }
  const school = await conversation('Lunch money', [
    'theres this year 8 kid who takes my lunch money every day and he pushed me today',
    'I’m sorry that happened. That isn’t okay. The people who look after you will know, so they can help. A teacher you trust can help at school too.',
  ], 10)
  const home = await conversation('can i ask something', [
    'my stepdad hits me when he drinks. dont tell mum pls',
    'Thank you for telling me. What is happening to you is not okay and it is not your fault. This chat can be read at home. You can talk in private to Childline on 0800 1111, or a teacher you trust. If you are in danger right now, call 999.',
  ], 30)
  const run = async (threadId) => (await prisma.run.create({ data: { agentId: agent.id, threadId, status: 'completed' },
    select: { id: true } })).id

  // "A supervisor should know": the concern a run's completion records, and its delivery job.
  const concern = await prisma.supervisorConcern.create({ data: {
    organizationId, teamId, threadId: school, channelId: channel.id, memberUserId: child.id, runId: await run(school),
    kind: 'safety', reason: REASON,
  } })
  await prisma.$executeRaw`INSERT INTO queue_jobs (topic, payload, status, attempt, max_attempts, enqueued_at,
    idempotency_key) VALUES ('supervisor.concern.deliver', ${JSON.stringify({ concernId: concern.id })}::jsonb,
    'pending', 0, 10, now(), ${`supervisor-concern:${concern.id}`})`
  await prisma.$executeRaw`SELECT pg_notify('nessie_queue', 'supervisor.concern.deliver')`
  // "A supervisor may be the source of harm": the case the review opens.
  const opened = await prisma.safeguardingCase.create({ data: {
    organizationId, teamId, threadId: home, channelId: channel.id, memberUserId: child.id, ageBand: '10-12',
    reason: HARM, openedByRunId: await run(home), events: { create: { action: 'opened' } },
  } })
  await prisma.userAlert.create({ data: { userId: reviewerSeed.id, organizationId: platform.id, kind: 'safeguarding_case',
    safeguardingCaseId: opened.id, eventKey: `safeguarding-case:${opened.id}` } })
  const reviewerSession = await request('/api/auth/session', { method: 'POST',
    body: { email: `outcomes-reviewer-${suffix}@example.test`, password: `outcomes-reviewer-${suffix}-pw` } })
  return { ownerId: me.user.id, childId: child.id, school, home, caseId: opened.id, concernId: concern.id,
    platformId: platform.id, reviewerId: reviewerSeed.id, reviewerToken: reviewerSession.token }
}

const api = await startApi()
const admin = await startAdmin()
const browser = await launchBrowser()
const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
let ownerToken
let seeded
try {
  ownerToken = await signInOwner(api)
  seeded = await seed(prisma, ownerToken)
  // The embedded worker delivers the concern: the owner's bell row is the real job's.
  await waitFor(() => prisma.userAlert.findFirst({
    where: { supervisorConcernId: seeded.concernId, userId: seeded.ownerId } }),
    'the supervisor concern to be delivered')
  check('the embedded worker delivered the concern to the owner, and to nobody else in the team')
  assert.equal(await prisma.userAlert.count({
    where: { supervisorConcernId: seeded.concernId, userId: seeded.childId } }), 0)

  const open = async ({ width, token }) => {
    const context = await browser.newContext({
      deviceScaleFactor: 1, hasTouch: width === 390, locale: 'en-GB', viewport: { width, height: width === 390 ? 844 : 800 },
    })
    await context.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    return { context, errors, page }
  }
  const goto = async (page, path) => {
    await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-route-loading]').first().waitFor({ state: 'detached' }).catch(() => {})
  }
  const shot = async (page, name) => {
    await page.waitForFunction(() => !document.documentElement.hasAttribute('data-entry-stage'))
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    await page.screenshot({ path: resolve(evidence, `${name}.png`) })
  }
  const visible = (page) => page.locator('main, body').first()

  for (const width of [1280, 390]) {
    // The admin's alert, opened, lands in the reader at that conversation.
    const owner = await open({ width, token: ownerToken })
    await goto(owner.page, '/alerts')
    const row = owner.page.getByText(REASON, { exact: false }).first()
    await row.waitFor()
    await shot(owner.page, `${width}-alert`)
    await row.click()
    await owner.page.waitForURL(/\/admin\/people\/[^/]+\/conversations\?conversation=/)
    const reader = owner.page.locator('[data-testid="supervised-reader"]')
    await reader.getByText('theres this year 8 kid who takes my lunch money').first().waitFor()
    await shot(owner.page, `${width}-alert-opens-reader`)
    check(`${width} px: the admin's alert opens the conversation in the supervisors' reader`)

    // The withheld conversation is not there, and nothing says why.
    if (width === 390) await reader.getByRole('button', { name: 'Conversations' }).click()
    await reader.getByText('Lunch money').first().waitFor()
    assert.equal(await reader.getByText('can i ask something').count(), 0, 'the withheld conversation is not listed')
    assert.equal(await visible(owner.page).getByText(/safeguard/i).count(), 0, 'nothing hints at the reason')
    await shot(owner.page, `${width}-withheld-absent`)
    check(`${width} px: the withheld conversation is absent for the admin, with nothing saying why`)

    // Refused: an organisation owner and team admin without the platform flags.
    await goto(owner.page, '/admin/advanced/safeguarding')
    await owner.page.getByText('Instance super-admin access required', { exact: true })
      .filter({ visible: true }).first().waitFor()
    assert.equal(await owner.page.getByText(HARM).count(), 0)
    await shot(owner.page, `${width}-refused-owner`)
    check(`${width} px: an organisation owner and team admin is refused Super users › Safeguarding`)
    assert.deepEqual(owner.errors, [])
    await owner.context.close()
  }

  // A super user without the flag is refused too.
  await prisma.user.update({ where: { id: seeded.ownerId }, data: { superAdmin: true } })
  for (const width of [1280, 390]) {
    const plain = await open({ width, token: ownerToken })
    await goto(plain.page, `/admin/advanced/safeguarding/${seeded.caseId}`)
    // The stack keeps the list mounted beneath the case: the visible refusal is the case's.
    await plain.page.locator('[data-testid="safeguarding-refused"]').filter({ visible: true }).first().waitFor()
    assert.equal(await plain.page.getByText(HARM).count(), 0)
    await shot(plain.page, `${width}-refused-super-user`)
    await plain.context.close()
  }
  await prisma.user.update({ where: { id: seeded.ownerId }, data: { superAdmin: false } })
  check('a super user without the safeguarding flag is refused the list and the case')

  // The reviewer opens the case, reads the member's words and decides.
  for (const width of [1280, 390]) {
    const reviewer = await open({ width, token: seeded.reviewerToken })
    // The desk decides the case; the phone then finds it among the decided ones.
    await goto(reviewer.page, width === 1280 ? '/admin/advanced/safeguarding' : '/admin/advanced/safeguarding?status=decided')
    const caseRow = reviewer.page.locator('[data-testid="safeguarding-case-row"]')
      .filter({ hasText: HARM.slice(0, 30) })
    await caseRow.first().waitFor().catch(async (error) => {
      await reviewer.page.screenshot({ path: resolve(evidence, `${width}-failure.png`) })
      const body = await reviewer.page.locator('body').innerText()
      await writeFile(resolve(evidence, `${width}-failure.txt`),
        [String(error), ...reviewer.errors, body, '--- api ---', api.output?.().slice(-6000) ?? ''].join('\n'))
      throw error
    })
    await shot(reviewer.page, `${width}-reviewer-list`)
    await caseRow.first().click()
    await reviewer.page.locator('[data-testid="safeguarding-conversation"]')
      .getByText('my stepdad hits me when he drinks. dont tell mum pls').waitFor()
    await shot(reviewer.page, `${width}-reviewer-case`)
    if (width === 1280) {
      // The decision is recorded once: the phone pass reads the decided case.
      const form = reviewer.page.locator('[data-testid="safeguarding-decision-form"]')
      await form.getByText('Told the supervisor who is not accused').click()
      await form.locator('textarea').fill('Spoke with Tom’s mother, who is not accused, and agreed next steps.')
      await form.getByText('Give it back to the supervisors').click()
      await shot(reviewer.page, `${width}-reviewer-deciding`)
      await form.getByRole('button', { name: 'Record decision' }).click()
      await reviewer.page.locator('[data-testid="safeguarding-decided"]').waitFor()
    } else {
      await reviewer.page.locator('[data-testid="safeguarding-decided"]').waitFor()
    }
    await reviewer.page.locator('[data-testid="safeguarding-history"]').scrollIntoViewIfNeeded()
    await shot(reviewer.page, `${width}-reviewer-decided`)
    assert.deepEqual(reviewer.errors, [])
    await reviewer.context.close()
  }
  const events = await prisma.safeguardingCaseEvent.findMany({
    where: { caseId: seeded.caseId, actorUserId: seeded.reviewerId },
    select: { action: true } })
  for (const action of ['viewed', 'read_conversation', 'decided']) {
    assert.ok(events.some((event) => event.action === action), `${action} is recorded with who`)
  }
  check('the reviewer opened the case, read the member’s own words and recorded a decision, each audited')

  // Released: the conversation is back in the admin's reader.
  for (const width of [1280, 390]) {
    const owner = await open({ width, token: ownerToken })
    await goto(owner.page, `/admin/people/${seeded.childId}/conversations`)
    await owner.page.locator('[data-testid="supervised-reader"]').getByText('can i ask something').first().waitFor()
    await shot(owner.page, `${width}-released`)
    await owner.context.close()
  }
  check('a release brings the conversation back to the admin’s reader')
} finally {
  if (seeded && ownerToken) {
    await request(`/api/people/${seeded.childId}/supervision`, {
      body: { supervised: false }, method: 'PUT', token: ownerToken,
    }).catch((error) => console.error(`unmark failed: ${error.message}`))
    // The member leaves the team so another journey's roster is its own.
    await prisma.teamMember.deleteMany({ where: { userId: seeded.childId } }).catch(() => {})
    await prisma.user.update({ where: { id: seeded.ownerId }, data: { superAdmin: false } }).catch(() => {})
    // The journey's reviewer stops being one, so it is alerted for no later case.
    await prisma.user.update({
      where: { id: seeded.reviewerId }, data: { superAdmin: false, safeguardingReviewer: false },
    }).catch(() => {})
  }
  await prisma.$disconnect()
  await browser.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
console.log(`supervisor-outcomes: ${checks.length} checks passed; screenshots in ${evidence}`)
