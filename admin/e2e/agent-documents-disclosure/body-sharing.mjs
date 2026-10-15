import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { ADMIN_URL, API_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { seedPublishedReview } from './published-review.mjs'

if (!databaseUrl()) throw new Error('DATABASE_URL is required')
const artifacts = process.env.KNOWLEDGE_BODY_SHARING_ARTIFACTS ?? resolve('e2e/screenshots/knowledge-body-sharing')
await mkdir(artifacts, { recursive: true })
await assertFreshServersAvailable()
const api = await startApi({ reuseExisting: false })
let admin
let browser
const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl() } } })
const fetchPage = (token, pageId) => fetch(`${API_URL}/api/knowledge-base/pages/${pageId}`,
  { headers: { authorization: `Bearer ${token}` } })
const screenshot = async (page, name) => {
  if (await page.locator('[data-phone-navigation-viewport]').count()) await waitForStackSettled(page)
  await page.screenshot({ path: resolve(artifacts, name), fullPage: true, animations: 'disabled' })
}

// This real local stack deliberately has no optional avatars or external UOA billing credentials.
// Classify only those exact dependencies; every document response and JavaScript exception stays fatal.
const observeBrowser = (page, userId, pageId) => {
  const exceptions = [], consoleErrors = [], responses = [], pending = []
  page.on('pageerror', error => exceptions.push(String(error)))
  page.on('console', message => {
    if (message.type() === 'error') consoleErrors.push({ text: message.text(), url: message.location().url })
  })
  page.on('response', response => {
    if (response.status() < 400) return
    pending.push(response.json().catch(() => null).then(body => responses.push({
      path: new URL(response.url()).pathname, status: response.status(), code: body?.error?.code,
    })))
  })
  return async intentionalConflict => {
    await Promise.all(pending)
    const sharePath = `/api/knowledge-base/pages/${pageId}/project-body-disclosure`
    const expected = response => response.status === 404
      && ['/api/team/avatar', `/api/users/${userId}/avatar`].includes(response.path)
      || response.status === 503 && response.path === '/api/billing/capability'
        && response.code === 'UOA_BILLING_UNCONFIGURED'
      || intentionalConflict && response.status === 409 && response.path === sharePath
        && response.code === 'DOCUMENT_BODY_DISCLOSURE_UNAVAILABLE'
    assert.deepEqual(exceptions, [], 'JavaScript page errors remain fatal')
    assert.deepEqual(responses.filter(response => !expected(response)), [], 'no unexpected HTTP refusal')
    assert.deepEqual(consoleErrors.filter(error => !responses.some(response => expected(response)
      && error.url === `${ADMIN_URL}${response.path}` && error.text.includes(`status of ${response.status}`))), [],
    'no unexpected console error')
    assert.equal(responses.filter(response => response.path === sharePath && response.status === 409).length,
      intentionalConflict ? 1 : 0, 'only the deliberate stale-review click conflicts')
    console.log(JSON.stringify({ viewport: page.viewportSize(), expectedResourceRefusals: responses }))
  }
}
try {
  const seed = await seedTeam(api)
  const meResponse = await fetch(`${API_URL}/api/auth/me`, { headers: { authorization: `Bearer ${seed.token}` } })
  const me = (await meResponse.json()).data
  const agentResponse = await fetch(`${API_URL}/api/agents`, { method: 'POST',
    headers: { authorization: `Bearer ${seed.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: `Published body reviewer ${randomUUID().slice(0, 8)}`, role: 'assistant' }) })
  assert.equal(agentResponse.status, 201, await agentResponse.clone().text())
  const agent = (await agentResponse.json()).data
  admin = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const f = await seedPublishedReview({ prisma, token: seed.token, seed, agentId: agent.id })
    const body = '<h1>Paper Kite decision</h1><p>The launch is 27 November.</p>'
    for (let version = 3; version <= 4; version++) await f.provider.updatePage(f.pageId, {
      organizationId: f.organizationId, authorId: agent.id, authorType: 'agent',
      baseVersionId: f.publishedVersionId, body,
      basisScopes: [{ scopeType: 'user', scopeId: me.user.id }],
    })
    const v4 = (await f.provider.getPage(f.organizationId, f.pageId)).latestVersion
    assert.equal(v4.versionNumber, 4)
    await f.provider.publishPage({ organizationId: f.organizationId, pageId: f.pageId,
      actorUserId: me.user.id, expectedVersionId: v4.id })
    assert.equal((await fetchPage(f.readerToken, f.pageId)).status, 403)
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), f.token)
    const page = await context.newPage()
    const assertOwnerBrowser = observeBrowser(page, me.user.id, f.pageId)
    await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${f.spaceId}?pageId=${f.pageId}`, { timeout: 120_000 })
    const doorway = page.getByRole('button', { name: 'Review published sharing', exact: true })
    await doorway.waitFor()
    await screenshot(page, `published-doorway-${width}.png`)
    await doorway.click()
    const dialog = page.getByRole('dialog', { name: 'Share published body with project' })
    await dialog.getByTestId('published-body-review').getByText('The launch is 27 November.', { exact: true }).waitFor()
    assert.match(await dialog.innerText(), /Version 4/)
    assert.ok(!(await dialog.innerText()).includes(f.secret))
    await screenshot(page, `review-v4-${width}.png`)
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    assert.equal(await prisma.disclosureGrant.count({ where: { knowledgeVersionId: v4.id } }), 0)
    await doorway.click()
    await dialog.getByTestId('published-body-review').getByText('The launch is 27 November.', { exact: true }).waitFor()
    await f.provider.updatePage(f.pageId, { organizationId: f.organizationId, authorId: agent.id,
      authorType: 'agent', body: '<h1>PRIVATE_PENDING_TITLE</h1><p>PRIVATE_PENDING_BODY</p>',
      basisScopes: [{ scopeType: 'user', scopeId: me.user.id }] })
    const shareResponse = page.waitForResponse(response => response.request().method() === 'POST'
      && response.url().endsWith(`/pages/${f.pageId}/project-body-disclosure`))
    await dialog.getByRole('button', { name: 'Share this body with project', exact: true }).click()
    const response = await shareResponse
    assert.equal(response.status(), 201, await response.text())
    const args = response.request().postDataJSON()
    assert.equal(args.versionId, v4.id)
    assert.deepEqual(Object.keys(args).sort(), ['basisHash', 'contentHash', 'projectId', 'versionId'])
    await dialog.getByRole('status').getByText('This published body is shared with the project.').waitFor()
    await dialog.getByRole('button', { name: 'Stop sharing this body', exact: true }).click({ trial: true })
    await screenshot(page, `shared-v4-${width}.png`)
    const read = await fetchPage(f.readerToken, f.pageId)
    assert.equal(read.status, 200)
    const projected = (await read.json()).data
    assert.equal(projected.publishedReadOnly, true)
    assert.equal(projected.latestVersion.id, v4.id)
    assert.ok(!JSON.stringify(projected).includes('PRIVATE_PENDING') && !JSON.stringify(projected).includes(f.secret))
    for (const suffix of ['versions', 'annotations', 'info', 'backlinks', 'attachments']) {
      const raw = await fetch(`${API_URL}/api/knowledge-base/pages/${f.pageId}/${suffix}`,
        { headers: { authorization: `Bearer ${f.readerToken}` } })
      assert.equal(raw.status, 403, `${suffix} remains outside a derived-body release`)
      assert.ok(!(await raw.text()).includes(f.secret))
    }
    const readerContext = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    await readerContext.addInitScript(token => localStorage.setItem('nessie.admin.token', token), f.readerToken)
    const reader = await readerContext.newPage()
    const assertReaderBrowser = observeBrowser(reader, f.readerId, f.pageId)
    await reader.goto(`${ADMIN_URL}/knowledge-base/spaces/${f.spaceId}?pageId=${f.pageId}`, { timeout: 120_000 })
    await reader.locator('.kb-reader').getByText('The launch is 27 November.', { exact: true }).waitFor()
    assert.equal(await reader.getByRole('button', { name: 'Review published sharing', exact: true }).count(), 0)
    assert.ok(!(await reader.content()).includes('PRIVATE_PENDING'))
    await screenshot(reader, `released-reader-${width}.png`)
    await assertReaderBrowser(false)
    await readerContext.close()
    const revokeResponse = page.waitForResponse(response => response.request().method() === 'DELETE'
      && response.url().includes('/api/disclosure-grants/'))
    await dialog.getByRole('button', { name: 'Stop sharing this body', exact: true }).click()
    assert.equal((await revokeResponse).status(), 200)
    await dialog.getByRole('button', { name: 'Share this body with project', exact: true }).waitFor()
    assert.equal((await fetchPage(f.readerToken, f.pageId)).status, 403)
    // Current dialog still names v4. Publishing v6 cannot turn its button into an unseen release.
    const changed = await f.provider.updatePage(f.pageId, { organizationId: f.organizationId,
      authorId: agent.id, authorType: 'agent', baseVersionId: v4.id,
      body: '<h1>New publication</h1><p>The decision changed.</p>' })
    await f.provider.publishPage({ organizationId: f.organizationId, pageId: f.pageId,
      expectedVersionId: changed.latestVersion.id, actorUserId: me.user.id })
    const stale = page.waitForResponse(response => response.request().method() === 'POST'
      && response.url().endsWith(`/pages/${f.pageId}/project-body-disclosure`))
    await dialog.getByRole('button', { name: 'Share this body with project', exact: true }).click()
    assert.equal((await stale).status(), 409)
    await dialog.getByRole('alert').getByText(
      'This review is no longer current. Close it and review the published body again.', { exact: true }).waitFor()
    await screenshot(page, `stale-review-${width}.png`)
    assert.equal(await prisma.disclosureGrant.count({ where: { knowledgeVersionId: changed.latestVersion.id } }), 0)
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    await doorway.click()
    await dialog.getByTestId('published-body-review').getByText('The decision changed.', { exact: true }).waitFor()
    assert.match(await dialog.innerText(), /Version 6/)
    assert.equal(await dialog.getByRole('alert').count(), 0, 'reopening discards the stale error')
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    assert.equal(await prisma.disclosureGrant.count({ where: { knowledgeVersionId: changed.latestVersion.id } }), 0)
    await assertOwnerBrowser(true)
    await context.close()
  }
  console.log('published body sharing: 2 widths passed, 10 screenshots; exact v4/cancel/share/revoke/stale HTTP verified')
} finally {
  await browser?.close()
  await prisma.$disconnect()
  await stopProcess(admin)
  await stopProcess(api)
}
