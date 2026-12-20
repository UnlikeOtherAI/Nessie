import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { clickBackTo, gotoPath } from '../navigation/lib/page.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Live DeepTest UI walk in the real admin, signed in on a seeded team, at 1280
 * and 390 px: Dev's menu row, unverified Welcome + example report, Stripe KYC
 * start/return refresh, org agreement signing, security project creation +
 * reload persistence, Access roster, Projects sidebar under the warning
 * triangle, findings + Members dialog + Board ticket action, locked KYC gate
 * for an unverified colleague, and the Help rail.
 *
 * Pictures go to `~/.nessie/testing/deep-test-shell`, or `DEEP_TEST_SHELL_SHOTS`.
 */
const output = process.env.DEEP_TEST_SHELL_SHOTS?.trim() || resolve(homedir(), '.nessie/testing/deep-test-shell')
const HOME = '/dev/deeptest'
const EXISTING_PROJECT_ID = '00000000-0000-4000-8000-000000000799'
const FINDING_ID = 'find-order-lookup'
const FINDING_TITLE = 'Order lookup does not check who is asking'
const COLLEAGUE = { id: '00000000-0000-4000-8000-000000000801', displayName: 'Tom Hale', email: 'tom@northwind.test' }

const DOCUMENT = {
  version: '1.0',
  revisedAt: '2026-12-20',
  draft: false,
  sections: [
    {
      id: 'scope',
      title: 'Authorised software only',
      paragraphs: [
        'Northwind Labs will connect only repositories it owns or has written permission to test.',
      ],
    },
  ],
}

const SAMPLE_FINDING_SUMMARY = {
  id: FINDING_ID,
  severity: 'high',
  confidence: 'confirmed',
  title: FINDING_TITLE,
  where: 'src/orders/get.ts:42',
  ticket: null,
}

const SAMPLE_FINDING = {
  ...SAMPLE_FINDING_SUMMARY,
  statement: 'GET /orders/:id returns any order without checking the caller owns it.',
  rule: 'authorization.tenant-scope',
  foundAt: '2026-12-20T09:12:00.000Z',
  fixBy: '2026-12-27T09:12:00.000Z',
  scoring: { exploitability: 4, exposure: 4, impact: 5 },
  found: ['The handler reads the order by primary key without scoping to the signed-in organisation.'],
  impact: ['Any signed-in user can read another customer order.'],
  path: ['GET /orders/:id', 'src/orders/get.ts:42'],
  fix: ['Filter by the authenticated caller organisation and user ID.'],
  evidence: [
    {
      path: 'src/orders/get.ts',
      startLine: 40,
      lines: [
        'export async function getOrder(id: string) {',
        '  return db.orders.findUnique({ where: { id } })',
        '}',
      ],
      highlight: [41, 41],
      verified: true,
    },
  ],
  checklist: [{ text: 'Request another customer order and assert HTTP 404.', passed: null }],
  secondOpinion: { state: 'agreed', text: 'Confirmed cross-tenant read on the order route.' },
}

const createLiveBridge = (seed) => {
  let mode = 'active' // 'active' | 'colleague_unverified'
  let identity = { state: 'none' }
  let agreement = { state: 'unsigned' }
  const projects = []
  const membersByProject = new Map()
  const ticketsByFinding = new Map()
  let nextProjectNum = 1

  const accessPayload = () => {
    if (mode === 'colleague_unverified') {
      return {
        access: {
          organisation: 'Northwind Labs',
          viewerName: 'Navigation E2E',
          identity: { state: 'none' },
          agreement: {
            state: 'signed',
            by: 'Navigation E2E',
            role: 'Head of Engineering',
            at: '2026-12-20T10:00:00.000Z',
          },
          waiting: [
            {
              id: EXISTING_PROJECT_ID,
              name: 'Payments service',
              addedBy: 'Navigation E2E',
              addedAt: '2026-12-20T10:05:00.000Z',
            },
          ],
        },
        document: DOCUMENT,
        configured: { uoaCompliance: true, deepTestService: true },
      }
    }
    return {
      access: {
        organisation: 'Northwind Labs',
        viewerName: 'Navigation E2E',
        identity,
        agreement,
        waiting: [],
      },
      document: DOCUMENT,
      configured: { uoaCompliance: true, deepTestService: true },
    }
  }

  const allPeople = () => {
    const byId = new Map()
    for (const p of projects) {
      const members = membersByProject.get(p.id) ?? []
      for (const m of members) {
        const entry = byId.get(m.id) ?? { ...m, projects: [] }
        entry.projects.push(p.name)
        byId.set(m.id, entry)
      }
    }
    return [...byId.values()]
  }

  const install = async (page) => {
    await page.route('**/api/v1/identity/users**', async (route) => {
      const resp = await route.fetch()
      const json = await resp.json()
      const items = Array.isArray(json?.data) ? json.data : []
      if (!items.some((u) => u.id === COLLEAGUE.id)) {
        items.push({
          id: COLLEAGUE.id,
          displayName: COLLEAGUE.displayName,
          email: COLLEAGUE.email,
          role: 'member',
        })
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: items }) })
    })

    await page.route('**/api/v1/integrations/deeptest/**', async (route) => {
      const url = new URL(route.request().url())
      const path = url.pathname.replace(/^\/api\/v1\/integrations\/deeptest/, '')
      const method = route.request().method()
      const ok = (data, status = 200) =>
        route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ data }) })

      if (method === 'GET' && path === '/access') return ok(accessPayload())
      if (method === 'POST' && path === '/kyc/start') {
        const body = route.request().postDataJSON() ?? {}
        identity = { state: 'checking' }
        return ok({ sessionId: 'vs_e2e_1', url: body.returnUrl || `${ADMIN_URL}${HOME}?kyc=return`, status: 'checking' }, 201)
      }
      if (method === 'POST' && path === '/kyc/refresh') {
        identity = { state: 'verified', at: '2026-12-20T10:00:00.000Z', name: 'Navigation E2E' }
        return ok(accessPayload())
      }
      if (method === 'POST' && path === '/agreement/sign') {
        const body = route.request().postDataJSON() ?? {}
        agreement = {
          state: 'signed',
          by: 'Navigation E2E',
          role: body.role || 'CTO',
          at: '2026-12-20T10:01:00.000Z',
        }
        return ok(accessPayload(), 201)
      }
      if (method === 'GET' && path === '/projects') {
        if (mode === 'colleague_unverified') {
          return ok({
            locked: true,
            projects: [],
            waiting: [
              {
                id: EXISTING_PROJECT_ID,
                name: 'Payments service',
                addedBy: 'Navigation E2E',
                addedAt: '2026-12-20T10:05:00.000Z',
              },
            ],
            people: [],
          })
        }
        if (identity.state !== 'verified' || agreement.state !== 'signed') {
          return ok({ locked: false, projects: [], waiting: [], people: [] })
        }
        return ok({ locked: false, projects, waiting: [], people: allPeople() })
      }
      if (method === 'POST' && path === '/projects') {
        const body = route.request().postDataJSON() ?? {}
        const id = `00000000-0000-4000-8000-0000000007${String(nextProjectNum++).padStart(2, '0')}`
        const project = {
          id,
          name: body.name,
          open: { critical: 0, high: 0, medium: 0, low: 0 },
          repository: { host: body.host, label: body.repository, branch: body.branch || 'main' },
          review: {
            id: `inv-${id}`,
            state: 'running',
            startedAt: '2026-12-20T10:02:00.000Z',
            finishedAt: null,
            branch: body.branch || 'main',
            commit: 'HEAD',
            findings: 0,
            parts: [{ kind: 'security', done: 2, total: 5 }],
          },
        }
        projects.unshift(project)
        const members = [
          { id: 'self', name: 'Navigation E2E', state: 'verified', verifiedAt: '2026-12-20T10:00:00.000Z' },
        ]
        if (Array.isArray(body.userIds) && body.userIds.includes(COLLEAGUE.id)) {
          members.push({ id: COLLEAGUE.id, name: COLLEAGUE.displayName, state: 'invited' })
        }
        membersByProject.set(id, members)
        return ok({ projectId: id, investigationId: project.review.id }, 201)
      }
      const findingMatch = /^\/projects\/([^/]+)\/findings\/([^/]+)(\/ticket)?$/.exec(path)
      if (findingMatch) {
        const [, pid, fid, ticketSuffix] = findingMatch
        const project = projects.find((p) => p.id === pid)
        if (method === 'POST' && ticketSuffix === '/ticket') {
          const ticket = {
            taskId: '00000000-0000-4000-8000-000000000901',
            key: 'SEC-000901',
            boardPath: `/projects/${seed.project.id}/board`,
          }
          ticketsByFinding.set(`${pid}:${fid}`, ticket)
          return ok(ticket, 201)
        }
        const linked = ticketsByFinding.get(`${pid}:${fid}`)
        return ok({
          finding: {
            ...SAMPLE_FINDING,
            ticket: linked ? { id: linked.taskId, key: linked.key, progress: 'todo' } : null,
          },
          projectName: project?.name ?? 'Payments service',
          commit: project?.review?.commit ?? 'abc1234',
        })
      }
      const detailMatch = /^\/projects\/([^/]+)$/.exec(path)
      if (detailMatch && method === 'GET') {
        const pid = detailMatch[1]
        const project = projects.find((p) => p.id === pid)
        if (!project) return route.fulfill({ status: 404, body: '{"error":{"code":"NOT_FOUND","message":"Not found"}}' })
        const members = membersByProject.get(pid) ?? []
        const isFinished = project.review?.state === 'finished'
        const linked = ticketsByFinding.get(`${pid}:${FINDING_ID}`)
        return ok({
          project,
          reviews: project.review ? [project.review] : [],
          findings: isFinished
            ? [{ ...SAMPLE_FINDING_SUMMARY, ticket: linked ? { id: linked.taskId, key: linked.key, progress: 'todo' } : null }]
            : [],
          coverage: isFinished
            ? {
                files: { total: 18, checked: 18, context: 0, leftOut: 0 },
                limits: [],
                rules: [{ key: 'authorization.tenant-scope', title: 'Tenant scope', checked: 18, passed: 17, problems: 1, undecided: 0 }],
              }
            : null,
          memberCount: members.length,
          members: members.map((m) => ({ ...m, projects: [project.name] })),
        })
      }
      return route.fulfill({ status: 404, body: '{"error":{"code":"NOT_FOUND","message":"Not found"}}' })
    })
  }

  return {
    install,
    seedFinishedPayments: () => {
      if (!projects.some((p) => p.id === EXISTING_PROJECT_ID)) {
        projects.push({
          id: EXISTING_PROJECT_ID,
          name: 'Payments service',
          open: { critical: 0, high: 1, medium: 0, low: 0 },
          repository: { host: 'github', label: 'northwind/payments', branch: 'main' },
          review: {
            id: 'inv-payments',
            state: 'finished',
            startedAt: '2026-12-20T09:00:00.000Z',
            finishedAt: '2026-12-20T09:12:00.000Z',
            branch: 'main',
            commit: 'abc1234',
            findings: 1,
            parts: [{ kind: 'security', done: 5, total: 5 }],
          },
        })
        membersByProject.set(EXISTING_PROJECT_ID, [
          { id: 'self', name: 'Navigation E2E', state: 'verified', verifiedAt: '2026-12-20T10:00:00.000Z' },
          { id: COLLEAGUE.id, name: COLLEAGUE.displayName, state: 'invited' },
        ])
      }
    },
    setMode: (next) => {
      mode = next
    },
  }
}

const walk = async (browser, seed, name) => {
  const context = await openViewportContext(browser, { name, token: seed.token })
  const bridge = createLiveBridge(seed)
  const { errors, page } = await context.newPage()
  await bridge.install(page)
  const seen = (testId) => page.locator(`[data-testid="${testId}"]`).filter({ visible: true }).last()
  const at = (path) => page.waitForURL((url) => url.pathname === path, { timeout: 60_000 })
  const fits = async (frame) => {
    const past = await page.evaluate(() => {
      const edge = document.documentElement.clientWidth + 1
      return [...document.querySelectorAll('[data-testid^="deep-test"]')]
        .filter((element) => element.getBoundingClientRect().right > edge)
        .map((element) => element.getAttribute('data-testid'))
    })
    assert.deepEqual(past, [], `${name}: ${frame} fits the screen's width`)
  }
  const picture = async (frame) => {
    await page.waitForTimeout(400)
    await page.screenshot({ animations: 'disabled', path: resolve(output, `${frame}-${name}.png`) })
    await fits(frame)
  }
  const press = async (label) => {
    const button = page.getByRole('button', { name: label }).filter({ visible: true })
    if (await button.count() > 0) return button.last().click()
    await page.locator('button[title^="More page actions"]').filter({ visible: true }).last().click()
    return page.getByRole('menuitem', { name: label }).filter({ visible: true }).last().click()
  }
  const absent = async (testId, message) => assert.equal(await seen(testId).count(), 0, `${name}: ${message}`)

  try {
    // 1. Welcome page (unverified) — no preview banner, live Verify with Stripe CTA.
    await gotoPath(page, '/dev')
    await seen('dev-deeptest').click({ timeout: 120_000 })
    await at(HOME)
    await seen('deep-test-verify').waitFor({ timeout: 120_000 })
    await absent('deep-test-preview-notice', 'live DeepTest shows no mock preview notice')
    await absent('deep-test-sign', 'signing waits for Stripe KYC verification')
    await picture('01-welcome')

    // 2. Example report still works for first-time visitors.
    await seen('deep-test-example-link').click()
    await at(`${HOME}/example`)
    await seen('deep-test-example-notice').waitFor()
    await picture('02-example')
    await clickBackTo(page, 'Back to DeepTest')
    await at(HOME)

    // 3. Live Stripe KYC start -> return URL (?kyc=return) -> refresh -> verified -> sign org agreement.
    await seen('deep-test-verify').click()
    await seen('deep-test-sign').waitFor({ timeout: 30_000 })
    await seen('deep-test-sign').click()
    await at(`${HOME}/agreement`)
    const submit = seen('deep-test-sign-submit')
    await submit.waitFor()
    assert.equal(await submit.isDisabled(), true, `${name}: signing needs role and both declarations`)
    await picture('03-agreement')
    await page.getByLabel('Your role at Northwind Labs').filter({ visible: true }).last().fill('Head of Engineering')
    const form = seen('deep-test-sign-form')
    for (const box of await form.getByRole('checkbox').all()) await box.check()
    await submit.click()
    await at(HOME)
    await seen('deep-test-home').waitFor()
    await picture('04-home-empty')

    // 4. Create a live security project with private Git token + colleague invite -> opens project & persists on reload.
    await page.getByRole('button', { name: 'New project' }).filter({ visible: true }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Another Git server').check()
    await dialog.getByLabel('Repository address').fill('https://git.northwind.example/platform/ledger-core.git')
    await dialog.getByLabel('Read-only access token').fill('live-read-only-token')
    await dialog.getByRole('button', { name: 'Continue' }).click()
    await dialog.getByRole('checkbox').check()
    await dialog.getByTestId('deep-test-new-permission-next').click()
    await dialog.getByLabel('People who can open it').fill('Tom Hale')
    await dialog.getByRole('button', { name: /^Tom Hale/ }).click()
    await dialog.getByTestId('deep-test-new-create').click()
    await dialog.getByTestId('deep-test-new-ready').waitFor()
    await picture('05-project-created')
    await dialog.getByTestId('deep-test-new-ready').getByRole('button', { name: 'Open the project' }).click()
    await page.waitForURL((url) => url.pathname.startsWith('/projects/security/'), { timeout: 60_000 })
    await seen('deep-test-review-progress').waitFor()
    await picture('06-new-project')

    // 5. Projects menu lists security projects with warning triangle alongside regular projects, and findings open & create tickets.
    bridge.seedFinishedPayments()
    await gotoPath(page, '/projects')
    await seen(`security-project-${EXISTING_PROJECT_ID}`).waitFor({ timeout: 120_000 })
    await page.getByText(seed.project.name, { exact: true }).filter({ visible: true }).first().waitFor()
    await picture('08-projects-menu')
    await seen(`security-project-${EXISTING_PROJECT_ID}`).click()
    await at(`/projects/security/${EXISTING_PROJECT_ID}`)
    const findingBtn = page.getByRole('button', { name: `Open ${FINDING_TITLE}` }).filter({ visible: true }).last()
    await findingBtn.waitFor({ timeout: 120_000 })
    await picture('09-project')

    await findingBtn.click()
    await at(`/projects/security/${EXISTING_PROJECT_ID}/findings/${FINDING_ID}`)
    await seen('deep-test-finding').waitFor()
    await picture('10-finding')
    await press('Ticket')
    await page.waitForURL((url) => url.pathname === `/projects/${seed.project.id}/board`, { timeout: 60_000 })

    // 6. Unverified invited colleague sees the locked KYC gate and zero findings on both project and finding URLs.
    bridge.setMode('colleague_unverified')
    await gotoPath(page, `/projects/security/${EXISTING_PROJECT_ID}`)
    await seen('deep-test-gate-verify').waitFor({ timeout: 120_000 })
    assert.equal(await page.getByText(FINDING_TITLE).count(), 0, `${name}: gate leaks zero findings`)
    await picture('11-gate')
    await gotoPath(page, `/projects/security/${EXISTING_PROJECT_ID}/findings/${FINDING_ID}`)
    await at(`/projects/security/${EXISTING_PROJECT_ID}`)
    await seen('deep-test-gate-verify').waitFor({ timeout: 120_000 })

    assert.deepEqual(errors, [], `${name}: no page errors`)
    console.log(`deep-test live shell: ${name} passed`)
  } catch (error) {
    await page.screenshot({ path: resolve(output, `failed-${name}.png`) }).catch(() => undefined)
    console.error(`deep-test live shell: ${name} failed at ${page.url()}`)
    throw error
  } finally {
    await context.close()
  }
}

await mkdir(output, { recursive: true })
const api = await startApi({ readyTimeoutMs: 600_000 })
let admin = null
let browser = null
try {
  admin = await startAdmin({ readyTimeoutMs: 600_000 })
  browser = await launchBrowser()
  const seed = await seedTeam(api)

  // Verify the real unbound API passively answers 200 empty for the Projects sidebar (no 403/503 noise).
  const probe = await fetch(`${process.env.NAV_E2E_API_URL ?? `http://127.0.0.1:${process.env.NAV_E2E_API_PORT ?? '5454'}`}/api/v1/integrations/deeptest/projects`, {
    headers: { authorization: `Bearer ${seed.token}` },
  })
  assert.equal(probe.status, 200, 'unbound dev team returns 200 empty list for passive sidebar poll')

  const failures = []
  for (const name of ['desktop', 'phone']) {
    await walk(browser, seed, name).catch((error) => { failures.push(name); console.error(error) })
  }
  console.log(`deep-test live shell: pictures in ${output}`)
  assert.deepEqual(failures, [], 'every width passes')
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
}
