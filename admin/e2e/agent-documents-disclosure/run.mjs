#!/usr/bin/env node
// An agent's documents never show a title whose version was read under a
// narrower disclosure basis than the viewer has — not in the page list, not
// in the page or comments reads, and not in the agent page's Instructions ›
// Its documents. It owns its API and admin through the navigation harness,
// on `NAV_E2E_API_PORT` / `NAV_E2E_ADMIN_PORT`, and refuses to adopt a
// server already listening there.
//
//   DATABASE_URL=… node admin/e2e/agent-documents-disclosure/run.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import {
  assertFreshServersAvailable,
  startAdmin,
  startApi,
  stopProcess,
} from '../navigation/lib/servers.mjs'
import { seedPublishedReview, publishedReviewFlow } from './published-review.mjs'

const screenshots = resolve(REPO_ROOT, 'e2e', 'screenshots', 'agent-documents-disclosure')
const screenshot = resolve(screenshots, 'restricted-title.png')
if (!databaseUrl()) throw new Error('DATABASE_URL is required')

const main = async () => {
  await assertFreshServersAvailable()
  const api = await startApi({ reuseExisting: false })
  const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl() } } })
  let admin = null
  let browser = null
  try {
    admin = await startAdmin({ reuseExisting: false })
    const seed = await seedTeam(api)
    const { token } = seed
    const call = async (path, init = {}) => {
      const response = await fetch(`${API_URL}${path}`, {
        ...init,
        headers: { authorization: `Bearer ${token}`, ...init.headers },
      })
      const payload = await response.json()
      if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(payload)}`)
      return payload.data
    }
    const me = await call('/api/auth/me')
    const organizationId = me.context.organizationId
    const agent = await call('/api/agents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `Disclosure browser ${Date.now()}`, role: 'assistant' }),
    })
    // The agent's documents home, provisioned by the read the Instructions
    // tab makes — the same door a person opens, not a second provisioning path.
    const docs = await call(`/api/agents/${agent.id}/docs`)
    const spaceId = docs.space?.id
    assert.ok(spaceId, 'the agent has a readable documents home')
    // Short enough that the documents list shows each name whole: it
    // shortens a long one in the middle, which no exact match can find.
    const controlTitle = `Visible ${randomUUID().slice(0, 8)}`
    const control = await call(`/api/knowledge-base/spaces/${spaceId}/pages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'document', title: controlTitle, body: '<p>visible</p>' }),
    })
    assert.ok(control.id, 'the control document was created')
    const secretMark = randomUUID().slice(0, 8)
    const secretTitle = `Restricted ${secretMark}`
    const restricted = await call(`/api/knowledge-base/spaces/${spaceId}/pages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'document', title: secretTitle, body: '<p>restricted</p>' }),
    })
    // The version was read under somebody else's basis: nothing the viewer
    // may see names it.
    await prisma.knowledgePageVersionBasisScope.create({
      data: {
        organizationId,
        scopeId: randomUUID(),
        scopeType: 'user',
        versionId: restricted.latestVersion.id,
      },
    })

    const listed = await call(`/api/knowledge-base/spaces/${spaceId}/pages`)
    assert.equal(listed.some((page) => page.id === control.id && page.title === controlTitle), true, 'page list retains an unrestricted control title')
    assert.equal(listed.some((page) => page.id === restricted.id || page.title === secretTitle), false, 'restricted version title is absent from the page list')
    for (const path of [
      `/api/knowledge-base/pages/${restricted.id}`,
      `/api/knowledge-base/pages/${restricted.id}/comments`,
    ]) {
      const response = await fetch(`${API_URL}${path}`, { headers: { authorization: `Bearer ${token}` } })
      const text = await response.text()
      assert.equal(response.ok, false, `${path} refuses an unreadable historical version`)
      assert.equal(text.includes(secretTitle), false, `${path} does not disclose the restricted title`)
    }

    browser = await launchBrowser()
    const page = await browser.newPage()
    await page.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    // The agent's documents are the Instructions tab's Its documents section.
    await page.goto(`${ADMIN_URL}/admin/agents/${agent.id}?tab=instructions`, { waitUntil: 'domcontentloaded' })
    await page.getByText('Documents can have narrower access than this agent. Don’t store secrets here.').waitFor()
    await page.getByText(controlTitle, { exact: true }).waitFor()
    // Nowhere in the page, whole or shortened, in text or in an attribute.
    assert.equal((await page.content()).includes(secretMark), false, 'the Agent Documents workspace never renders the restricted title')
    // The tab scrolls inside the page: bring the list the check is about into the shot.
    await page.getByText(controlTitle, { exact: true }).scrollIntoViewIfNeeded()
    await mkdir(screenshots, { recursive: true })
    await page.screenshot({ path: screenshot, fullPage: true })
    await page.close()
    const publishedFixture = await seedPublishedReview({ prisma, token, seed, agentId: agent.id })
    await publishedReviewFlow({ browser, fixture: publishedFixture, screenshots, prisma })
    console.log(`agent-documents-disclosure e2e: passed (${screenshot})`)
  } finally {
    await browser?.close()
    await prisma.$disconnect()
    await stopProcess(admin)
    await stopProcess(api)
    console.log('agent-documents-disclosure e2e: owned servers stopped')
  }
}

await main()
