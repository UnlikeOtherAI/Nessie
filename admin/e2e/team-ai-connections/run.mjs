import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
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
  const meResponse = await fetch(`${API_URL}/api/auth/me`, {
    headers: { authorization: `Bearer ${seed.token}` },
  })
  assert.equal(meResponse.status, 200)
  const me = (await meResponse.json()).data
  const ownSubscription = await prisma.modelSubscription.create({ data: {
    organizationId: org, userId: me.user.id, provider: 'kimi', providerAccountId: randomUUID(),
  } })
  const builtIn = await prisma.agent.findFirstOrThrow({
    where: { systemSlug: 'agent-designer', systemManaged: true },
  })
  const privateGrant = await prisma.modelSubscriptionAgentGrant.create({ data: {
    organizationId: org, agentId: builtIn.id,
    scopeUserId: me.user.id, subscriptionId: ownSubscription.id, supplierUserId: me.user.id,
    model: 'kimi-for-coding', provider: 'subscription/kimi' } })
  fixture = { agentId: agent.id, privateGrantId: privateGrant.id, subscriptionId: subscription.id,
    supplierId: supplier.id, org }
  browser = await launchBrowser()
  await mkdir(shots, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const context = await openViewportContext(browser, { name, token: seed.token })
    const { page, errors } = await context.newPage()
    await page.goto(`${ADMIN_URL}/admin/teams/${team.id}?tab=connections`)
    await page.getByRole('tab', { name: 'General', exact: true }).waitFor()
    assert.equal(await page.getByRole('tab', { name: 'Connected accounts', exact: true }).count(), 0)
    assert.equal(await page.getByRole('heading', { name: 'Agent model assignments' }).count(), 0)
    assert.equal(await page.getByRole('button', { name: /Assign your AI plan|Replace model selection/ }).count(), 0)
    assert.equal(await page.getByText('PRIVATE ACCOUNT LABEL').count(), 0)
    await page.screenshot({ path: resolve(shots, `${name}-team-general.png`), fullPage: true })
    await page.goto(`${ADMIN_URL}/admin/agents/${agent.id}?tab=settings`)
    const field = page.getByRole('combobox', { name: 'Model', exact: true })
    await field.waitFor()
    await assert.doesNotReject(() => page.waitForFunction(() =>
      document.querySelector('#agent-model')?.value.includes('Connection Supplier')))
    assert.match(await field.inputValue(), /Kimi for Coding.*Connection Supplier/)
    await field.click()
    const current = page.getByRole('option').filter({ hasText: 'Connection Supplier' })
    await current.waitFor()
    assert.equal(await current.getAttribute('aria-disabled'), 'true')
    await current.dispatchEvent('mousedown')
    await field.press('Enter')
    assert.equal(await field.getAttribute('aria-expanded'), 'true')
    // A disabled row is not a choice, so there is nothing to save and no Save to press.
    assert.equal(await page.getByRole('button', { name: /^Save/ }).count(), 0)
    assert.equal(await page.getByText('PRIVATE ACCOUNT LABEL').count(), 0)
    await page.screenshot({ path: resolve(shots, `${name}-disabled-model.png`), fullPage: true })
    await field.press('Escape')
    await page.screenshot({ path: resolve(shots, `${name}-agent-model.png`), fullPage: true })
    await page.goto(`${ADMIN_URL}/admin/agents/${builtIn.id}?tab=settings`)
    const privateField = page.getByRole('combobox', { name: 'Model', exact: true })
    await privateField.waitFor()
    await page.waitForFunction(() => document.querySelector('#agent-model')?.value.includes('Kimi for Coding'))
    assert.equal(await privateField.isEnabled(), true, 'the private model uses the ordinary enabled field')
    assert.equal(await page.getByRole('button', { name: /^Save/ }).count(), 0, 'the private model saves when it is chosen')
    assert.equal(await page.getByRole('textbox', { name: 'Name', exact: true }).isEnabled(), false)
    await privateField.scrollIntoViewIfNeeded()
    await page.screenshot({ path: resolve(shots, `${name}-built-in-model.png`), fullPage: true })
    assert.deepEqual(errors, [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
    await context.close()
  }
  console.log('Existing agent model dropdown and removal of the extra team interface verified on desktop and phone.')
} finally {
  await browser?.close()
  await stopProcess(admin)
  await stopProcess(api)
  if (fixture) {
    await prisma.modelSubscriptionAgentGrant.delete({ where: { id: fixture.privateGrantId } })
    await prisma.agent.update({ where: { id: fixture.agentId }, data: { deletedAt: new Date() } })
  }
  await prisma.$disconnect()
}
