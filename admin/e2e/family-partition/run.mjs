// Two apps, one sign-in (docs/standards/team-hosts.md, "Two apps, one sign-in"), against the real API in
// local mode, at 1280 and 390 px, in English and Czech:
//
// 1. A person with a work team and a family signs in at the family address (the admin under /app behind a
//    local proxy whose root stands in for the family website) and sees only the family: the family shell,
//    a /me naming only the family, no work team name anywhere, and no way to the work team by its id.
// 2. A session of the work app is not signed in at the family address.
// 3. The same person signs in at the work address and sees only the work team: the team menu lists no
//    family, and its create dialog offers no Family choice.
// 4. A person with only a work team who signs in at the family address is asked to make their family, and
//    nothing of their work team is shown.
//
// The browser sends an Origin on every request to the API in production, where the API has an address of
// its own; here the API sits behind the admin's dev proxy on the same address, where a browser omits it on a
// GET. The family proxy stamps its own origin on such a request, as a browser would across addresses.
//
//   export DATABASE_URL=postgresql://…   # a freshly created and migrated database
//   FAMILY_PARTITION_EVIDENCE_DIR=… pnpm --filter @nessie/admin test:e2e:family-partition
import assert from 'node:assert/strict'
import { execSync } from 'node:child_process'
import { randomBytes, scrypt as nodeScrypt } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

import { PrismaClient } from '@prisma/client'

const PROXY_PORT = Number(process.env.NESSIE_FAMILY_PROXY_PORT ?? 5612)
const FAMILY_ORIGIN = `http://family.localhost:${PROXY_PORT}`
// Before the API starts: it reads the family address at start. The owner signs in twice in each of four
// passes, past the per-account sign-in limit a real person meets.
process.env.NESSIE_FAMILY_ORIGIN = FAMILY_ORIGIN
process.env.NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX = '1000'
process.env.NESSIE_RATE_LIMIT_LOGIN_IP_MAX = '1000'

const { launchBrowser } = await import('../navigation/lib/browser.mjs')
const { ADMIN_PORT, ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } = await import('../navigation/lib/config.mjs')
const { readBootstrapToken, startAdmin, startApi, stopProcess } = await import('../navigation/lib/servers.mjs')

const proofDir = process.env.FAMILY_PARTITION_EVIDENCE_DIR ?? join(homedir(), '.nessie/testing/family-partition')
const scrypt = promisify(nodeScrypt)
const OWNER = { displayName: 'Sarah Carter', email: 'partition-owner@example.test', password: 'partition-owner-pass' }
const WORKER = { displayName: 'Wes Worker', email: 'partition-worker@example.test', password: 'partition-worker-pass' }
const WORK_TEAM = 'Partition Works Ltd'
const FAMILY = 'The Carters'

const call = async (path, { body, method = 'GET', token, origin } = {}) => {
  const response = await fetch(`${API_URL}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...(origin ? { origin } : {}) } })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text).data : null
}

/** One owner with a work team and a family in the local organisation, and a person with only the work team. */
const seed = async (apiServer) => {
  const bootstrapToken = readBootstrapToken(apiServer)
  if (!bootstrapToken) throw new Error('This journey needs a freshly created and migrated database')
  const owner = await call('/api/auth/bootstrap', { method: 'POST', body: { bootstrapToken, ...OWNER } })
  const { organizationId, teamId: workTeamId } = owner.me.context
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl() })
  try {
    await prisma.team.update({ where: { id: workTeamId }, data: { name: WORK_TEAM } })
    const project = await prisma.project.create({ data: { name: 'Carters home', organizationId } })
    const family = await prisma.team.create({ data: { name: FAMILY, projectId: project.id } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: family.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: owner.me.user.id, role: 'owner' } })
    await prisma.teamMember.create({ data: { teamId: family.id, userId: owner.me.user.id, role: 'owner' } })
    const salt = randomBytes(16).toString('hex')
    const key = (await scrypt(WORKER.password, salt, 64)).toString('hex')
    const worker = await prisma.user.create({ data: { displayName: WORKER.displayName, email: WORKER.email,
      passwordHash: `scrypt$${salt}$${key}` } })
    const workTeam = await prisma.team.findUniqueOrThrow({ where: { id: workTeamId }, select: { projectId: true } })
    await prisma.organizationMember.create({ data: { organizationId, userId: worker.id, role: 'member' } })
    await prisma.projectMember.create({ data: { projectId: workTeam.projectId, userId: worker.id, role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: workTeamId, userId: worker.id, role: 'member' } })
    // The family, with its starting set, through the API package's development command.
    const output = execSync(`pnpm --filter @nessie/api --silent team:interface --team ${family.id} --set family`
      + ` --name "${FAMILY}" --language en-GB`,
    { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl() } })
    assert.match(output, new RegExp(`${family.id}: family`))
    const workChannel = await prisma.channel.findFirst({ where: { projectId: workTeam.projectId },
      select: { id: true } })
    return { familyTeamId: family.id, familyProjectId: project.id, organizationId, workChannelId: workChannel?.id,
      workProjectId: workTeam.projectId, workTeamId }
  } finally { await prisma.$disconnect() }
}

/** A stand-in for the family address: its root is the website, /app and the admin's files are the admin's. */
const startFamilyProxy = () => new Promise((ready) => {
  const upstreamHeaders = (request) => ({ ...request.headers, host: `127.0.0.1:${ADMIN_PORT}`,
    ...(request.url?.startsWith('/api/') && !request.headers.origin ? { origin: FAMILY_ORIGIN } : {}) })
  const server = http.createServer((request, response) => {
    if (request.url === '/' || request.url === '/start') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      response.end('<!doctype html><title>Nessie Family</title><h1>The family website</h1>')
      return
    }
    const upstream = http.request({ host: '127.0.0.1', port: ADMIN_PORT, path: request.url, method: request.method,
      headers: upstreamHeaders(request) }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(response)
    })
    upstream.on('error', () => {
      if (!response.headersSent) response.writeHead(502)
      response.end()
    })
    request.pipe(upstream)
  })
  server.on('upgrade', (request, socket, head) => {
    const upstream = net.connect(ADMIN_PORT, '127.0.0.1', () => {
      const lines = Object.entries(upstreamHeaders(request)).map(([key, value]) => `${key}: ${value}`)
      upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`)
      upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
    upstream.on('error', () => socket.destroy())
  })
  server.listen(PROXY_PORT, '127.0.0.1', () => ready(server))
})

const WORDS = {
  'en-GB': { makeFamily: 'Make your family', switchTeam: 'Switch team', addTeam: 'Add team' },
  cs: { makeFamily: 'Založte svou rodinu', switchTeam: 'Přepnout tým', addTeam: 'Přidat tým' },
}

const watchErrors = (page) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.stack ?? String(error)))
  return errors
}

const signInWithPassword = async (page, words, person) => {
  const email = page.locator('input[type="email"], input[autocomplete="email"], input[name="email"]').first()
  await email.waitFor({ timeout: 120_000 })
  await email.fill(person.email)
  await page.locator('input[type="password"]').first().fill(person.password)
  await page.locator('form button[type="submit"]').first().click()
}

const bodyText = (page) => page.locator('body').innerText()
const me = (page) => page.evaluate(async () => {
  const token = localStorage.getItem('nessie.admin.token')
  const response = await fetch('/api/auth/me', { headers: { authorization: `Bearer ${token}` } })
  return { status: response.status, body: await response.json() }
})

const viewports = [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 390, height: 844 }]
const api = await startApi({ reuseExisting: false })
const admin = await startAdmin({ reuseExisting: true })
const proxy = await startFamilyProxy()
let browser
try {
  await mkdir(proofDir, { recursive: true })
  const world = await seed(api)
  browser = await launchBrowser()
  for (const locale of (process.env.FAMILY_PARTITION_LOCALES ?? 'en-GB,cs').split(',')) {
    const words = WORDS[locale]
    for (const viewport of viewports) {
      const tag = `${viewport.name}-${locale}`
      const shot = (page, step) => page.screenshot({ path: resolve(proofDir, `${tag}-${step}.png`) })
      const context = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale })
      const page = await context.newPage()
      const errors = watchErrors(page)
      try {
        // 1. The family address: the family only.
        await page.goto(`${FAMILY_ORIGIN}/app/login`, { timeout: 600_000 })
        await signInWithPassword(page, words, OWNER)
        await page.waitForURL((url) => url.pathname.startsWith('/app/family'), { timeout: 120_000 })
        await page.waitForFunction(() => document.documentElement.dataset.shell === 'family')
        await page.waitForTimeout(1_500)
        const familyMe = await me(page)
        assert.equal(familyMe.status, 200)
        assert.equal(familyMe.body.data.session.interface, 'family')
        assert.equal(familyMe.body.data.context.teamId, world.familyTeamId)
        const named = familyMe.body.data.memberships.flatMap((org) => org.projects.flatMap((project) =>
          project.teams.map((team) => team.teamId)))
        assert.deepEqual([...new Set(named)], [world.familyTeamId], 'the family app names only the family')
        assert.doesNotMatch(await bodyText(page), new RegExp(WORK_TEAM), 'no work team on the family screens')
        await shot(page, 'family-home')
        await page.goto(`${FAMILY_ORIGIN}/app/family/me`)
        await page.locator('.fme-account-card').waitFor()
        assert.equal(await page.locator('.fme-switch').count(), 0, 'one family: nothing to choose')
        assert.doesNotMatch(await bodyText(page), new RegExp(WORK_TEAM))
        assert.doesNotMatch(await bodyText(page), locale === 'cs' ? /\btým/iu : /\bteam\b|organisation|workspace/iu,
          'family words only')
        await shot(page, 'family-me')
        // Not by its id: a switch to it and a read of its chat answer as a team that is not theirs.
        const byId = await page.evaluate(async ({ work, channel }) => {
          const headers = { authorization: `Bearer ${localStorage.getItem('nessie.admin.token')}`,
            'content-type': 'application/json' }
          const switched = await fetch('/api/auth/switch-context', { method: 'POST', headers,
            body: JSON.stringify({ organizationId: work.organizationId, projectId: work.projectId,
              teamId: work.teamId }) })
          const read = channel ? await fetch(`/api/channels/${channel}`, { headers }) : null
          return { switched: switched.status, read: read?.status ?? null }
        }, { work: { organizationId: world.organizationId, projectId: world.workProjectId, teamId: world.workTeamId },
          channel: world.workChannelId })
        assert.equal(byId.switched, 403)
        if (byId.read !== null) assert.ok(byId.read === 403 || byId.read === 404, `read ${byId.read}`)
        if (world.workChannelId) {
          await page.goto(`${FAMILY_ORIGIN}/app/channels/${world.workChannelId}`)
          await page.waitForTimeout(3_000)
          assert.doesNotMatch(await bodyText(page), new RegExp(WORK_TEAM), 'not by its address either')
          await shot(page, 'family-work-address')
        }
        assert.deepEqual(errors, [])
        console.log(`PASS ${tag}: at the family address the person sees only their family`)

        // 2. The work address: the work team only, and nothing to make a family with.
        const work = await context.newPage()
        await work.goto(`${ADMIN_URL}/login`)
        await signInWithPassword(work, words, OWNER)
        await work.waitForURL((url) => url.pathname.startsWith('/channels'), { timeout: 120_000 })
        await work.waitForTimeout(1_500)
        const workMe = await me(work)
        assert.equal(workMe.body.data.session.interface, 'work')
        const workNamed = workMe.body.data.memberships.flatMap((org) => org.projects.flatMap((project) =>
          project.teams.map((team) => team.teamId)))
        assert.deepEqual([...new Set(workNamed)], [world.workTeamId], 'the work app names only the work team')
        const switcher = work.getByRole('button', { name: words.switchTeam, exact: true }).filter({ visible: true })
        if (await switcher.count()) {
          await switcher.first().click()
          await work.waitForTimeout(500)
          assert.doesNotMatch(await bodyText(work), new RegExp(FAMILY), 'the team menu lists no family')
          await shot(work, 'work-team-menu')
          // A local install has no create dialog (it is the sign-in service's); the dialog's missing Family
          // choice is checked against a signed-in service session in the family-address journey.
          const add = work.getByRole('button', { name: words.addTeam, exact: true })
          if (await add.count()) {
            await add.first().click()
            const dialog = work.getByRole('dialog')
            await dialog.waitFor()
            assert.equal(await dialog.getByRole('radio', { name: /Family|Rodina/u }).count(), 0, 'no Family choice')
            await shot(work, 'work-create-dialog')
            await work.keyboard.press('Escape')
          }
        }
        assert.doesNotMatch(await bodyText(work), new RegExp(FAMILY))
        await shot(work, 'work-home')
        console.log(`PASS ${tag}: at the work address the person sees only the work team`)

        // 3. The work session's bearer at the family address is not signed in there.
        const workToken = await work.evaluate(() => localStorage.getItem('nessie.admin.token'))
        const carried = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale })
        await carried.addInitScript((token) => { localStorage.setItem('nessie.admin.token', token) }, workToken)
        const away = await carried.newPage()
        await away.goto(`${FAMILY_ORIGIN}/app`)
        await away.locator('input[type="password"]').first().waitFor({ timeout: 120_000 })
        assert.doesNotMatch(await bodyText(away), new RegExp(WORK_TEAM))
        assert.equal((await me(away)).status, 401, 'the work session is not signed in at the family address')
        await shot(away, 'work-session-at-family')
        await carried.close()
        console.log(`PASS ${tag}: a work session is not signed in at the family address`)
      } catch (error) {
        const pages = await Promise.all(context.pages().map(async (open, index) => {
          await open.screenshot({ path: resolve(proofDir, `${tag}-diagnostic-${index}.png`) }).catch(() => {})
          return `--- ${open.url()}\n${await bodyText(open).catch(() => '')}`
        }))
        await writeFile(resolve(proofDir, `${tag}-diagnostic.txt`),
          `${pages.join('\n')}\n${errors.join('\n')}\n${error.stack}`)
        throw error
      } finally { await context.close() }

      // 4. Only a work team, at the family address: asked to make a family, shown nothing of work.
      const alone = await browser.newContext({ viewport, hasTouch: viewport.width < 1024, locale })
      const page4 = await alone.newPage()
      try {
        await page4.goto(`${FAMILY_ORIGIN}/app/login`)
        await signInWithPassword(page4, words, WORKER)
        await page4.getByRole('heading', { name: words.makeFamily }).waitFor({ timeout: 120_000 })
        assert.doesNotMatch(await bodyText(page4), new RegExp(WORK_TEAM), 'nothing of the work team')
        const workerMe = await me(page4)
        assert.equal(workerMe.body.data.context.outsideApp, true)
        assert.equal(workerMe.body.data.memberships.some((org) => org.projects.some((project) =>
          project.teams.length > 0)), false, 'no team is named to them here')
        assert.equal(await page4.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
        await page4.screenshot({ path: resolve(proofDir, `${tag}-make-family.png`) })
        console.log(`PASS ${tag}: somebody with only a work team is asked to make a family`)
      } catch (error) {
        await writeFile(resolve(proofDir, `${tag}-alone-diagnostic.txt`),
          `${page4.url()}\n${await bodyText(page4).catch(() => '')}\n${error.stack}`)
        throw error
      } finally { await alone.close() }
    }
  }
} finally {
  await browser?.close()
  proxy.close()
  await Promise.all([stopProcess(admin), stopProcess(api)])
}
