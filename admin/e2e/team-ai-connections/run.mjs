import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startApi, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'

const shots = process.env.NESSIE_GRANT_SHOTS ?? resolve('e2e/screenshots/team-ai-connections')
const prisma = new PrismaClient()
let api, admin, browser, fixture
const agentName = `Supplier-funded agent ${randomUUID().slice(0, 6)}`
try {
  api = await startApi({ reuseExisting: false })
  admin = await startAdmin({ reuseExisting: false })
  const seed = await seedTeam(api)
  const team = await prisma.team.findUniqueOrThrow({ where: { id: seed.team.id }, include: { project: true } })
  const org = team.project.organizationId
  const supplier = await prisma.user.create({ data: {
    email: `funding-ui-${randomUUID()}@test.local`, displayName: 'Connection Supplier',
  } })
  await prisma.organizationMember.create({ data: { organizationId: org, userId: supplier.id, role: 'member' } })
  const subscription = await prisma.modelSubscription.create({ data: {
    organizationId: org, userId: supplier.id, provider: 'kimi', providerAccountId: randomUUID(),
    accountLabel: 'PRIVATE ACCOUNT LABEL',
  } })
  const agent = await prisma.agent.create({ data: { name: agentName, organizationId: org,
    teamId: team.id, model: 'kimi-for-coding', provider: 'subscription/kimi', modelSubscriptionId: subscription.id } })
  await prisma.modelSubscriptionAgentGrant.create({ data: { organizationId: org, agentId: agent.id,
    subscriptionId: subscription.id, supplierUserId: supplier.id, model: 'kimi-for-coding',
    provider: 'subscription/kimi', version: agent.modelFundingVersion } })
  fixture = { agentId: agent.id, subscriptionId: subscription.id, supplierId: supplier.id, org }
  browser = await launchBrowser()
  await mkdir(shots, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const context = await openViewportContext(browser, { name, token: seed.token })
    const { page, errors } = await context.newPage()
    await page.goto(`${ADMIN_URL}/admin/teams/${team.id}?tab=connections`)
    await page.getByRole('heading', { name: 'Agent model assignments' }).waitFor()
    await page.getByRole('heading', { name: agentName, exact: true }).waitFor()
    const row = page.locator('div').filter({ has: page.getByRole('heading', { name: agentName, exact: true }) })
      .filter({ has: page.getByRole('button', { name: 'Replace model selection' }) }).last()
    await row.getByText(`kimi-for-coding — ${team.name} (Connection Supplier)`, { exact: true }).waitFor()
    assert.equal(await page.getByText('PRIVATE ACCOUNT LABEL').count(), 0)
    await row.getByRole('heading').scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(shots, `${name}-team-ai.png`), fullPage: true })
    await row.getByRole('button', { name: 'Replace model selection' }).click()
    await page.getByRole('dialog').getByText(/This shared agent may use your plan/).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Revoke your assignment' }).count(), 0)
    assert.equal(await page.getByRole('dialog').getByRole('option').count(), 0,
      'The supplier’s private catalogue is not offered to another person')
    await page.screenshot({ path: resolve(shots, `${name}-replace.png`), fullPage: true })
    assert.deepEqual(errors, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
    await context.close()
  }
  console.log('Team AI page and supplier isolation verified at desktop and phone widths.')
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
  if (fixture) {
    await prisma.agent.delete({ where: { id: fixture.agentId } })
    await prisma.modelSubscription.delete({ where: { id: fixture.subscriptionId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: fixture.org, userId: fixture.supplierId } })
    await prisma.user.delete({ where: { id: fixture.supplierId } })
  }
  await prisma.$disconnect()
}
