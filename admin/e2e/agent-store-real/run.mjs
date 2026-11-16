import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { PrismaClient } from '@prisma/client'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, databaseUrl } from '../navigation/lib/config.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { assertFreshServersAvailable, startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call, eventually, request } from './http.mjs'
import { openModel } from './model.mjs'
import { invisible, runRecalls, verifyInstall } from './persisted.mjs'
import { bootstrapPolicies, person, sourceAgent, switchTo, tenancy } from './seed.mjs'
import { approve, install, openPerson, publish } from './walk.mjs'

const SHOTS = resolve(process.env.AGENT_STORE_REAL_ARTIFACTS_DIR ?? tmpdir(),
  `agent-store-real-${Date.now()}`)
const url = databaseUrl()
if (!url) throw new Error('agent-store-real requires DATABASE_URL: a fresh migrated throwaway local database')
if (process.env.NAV_E2E_HEADED === '1') throw new Error('agent-store-real runs headless')
const prisma = new PrismaClient({ datasources: { db: { url } } })
assert.equal(await prisma.user.count(), 0, 'use a fresh database; this suite never deletes existing data')
await assertFreshServersAvailable()
await mkdir(SHOTS, { recursive: true })
const model = await openModel()
for (const name of ['UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
  'UOA_CONFIG_URL', 'UOA_DOMAIN', 'LEDGER_PROXY_TOKEN', 'REMEMBER_API_KEY', 'REMEMBER_BASE_URL']) delete process.env[name]
Object.assign(process.env, {
  LEDGER_PUBLIC_URL: model.url, NESSIE_ADMIN_ORIGIN: ADMIN_URL,
  NESSIE_AGENT_STORE_REVIEW_MODEL: 'openai/store-source',
  NESSIE_EMBEDDING_API_KEY: 'store-evaluation', NESSIE_EMBEDDING_BASE_URL: model.url,
  NESSIE_EMBEDDING_MODEL: 'store-embedding', NESSIE_EMBEDDING_PROVIDER: 'openai',
  NESSIE_MODEL_BASE_URL: model.url, NESSIE_MODEL_NAME: 'store-source',
})
let api
let admin
let browser
const people = []
const evidence = { case: 30, inference: 'deterministic HTTP model', persisted: {}, status: 'running' }
try {
  api = await startApi({ reuseExisting: false })
  admin = await startAdmin({ reuseExisting: false })
  browser = await launchBrowser()
  const seeded = await seedTeam(api)
  const me = await call('/api/auth/me', { token: seeded.token })
  const scope = { organizationId: me.context.organizationId, projectId: seeded.project.id, teamId: seeded.team.id }
  const ownerToken = await switchTo(seeded.token, scope)
  const colleague = await person(prisma, scope, 'member', 'Store colleague')
  const reviewer = await person(prisma, scope, 'owner', 'Store reviewer', true)
  const siblingScope = await tenancy(prisma, scope.organizationId, 'Sibling evaluation team')
  await prisma.teamMember.create({ data: { role: 'owner', teamId: siblingScope.teamId, userId: me.user.id } })
  await prisma.projectMember.create({ data: { projectId: siblingScope.projectId, role: 'owner', userId: me.user.id } })
  const siblingToken = await switchTo(ownerToken, siblingScope)
  const otherOrg = await prisma.organization.create({ data: { name: 'Other evaluation organisation' } })
  const otherScope = await tenancy(prisma, otherOrg.id, 'Other evaluation team')
  const outsider = await person(prisma, otherScope, 'owner', 'Store outsider')
  await bootstrapPolicies(prisma, otherScope.organizationId, outsider.id)
  const source = await sourceAgent(prisma, scope, ownerToken)
  const publisher = await openPerson(browser, ownerToken, SHOTS, 'owner')
  people.push(publisher)
  const teamPublished = await publish(publisher, source.id, ownerToken, 'team')
  const listing = await call(`/api/agent-store/listings/${teamPublished.slug}`, { token: colleague.token })
  const items = await call(`/api/agent-store/listings/${teamPublished.slug}/items`, { token: colleague.token })
  await invisible(teamPublished.slug, siblingToken, items.items[0].id)
  await invisible(teamPublished.slug, outsider.token, items.items[0].id)
  const installer = await openPerson(browser, colleague.token, SHOTS, 'member', 390)
  people.push(installer)
  const installedId = await install(installer, teamPublished.slug, 'Installed Handover')
  const memoryId = await verifyInstall(prisma, installedId, scope, colleague.id, teamPublished.versionId,
    colleague.token)
  for (const path of [`/api/agents/${installedId}`, `/api/agents/${installedId}/store`,
    `/api/agent-store/versions/${teamPublished.versionId}`]) {
    assert.equal((await request(path, { token: siblingToken })).status, 404,
      `an owner standing in the sibling team cannot read ${path}`)
  }
  const runId = await runRecalls(prisma, model, scope, ownerToken, installer, installedId)
  await call(`/api/agents/${installedId}/store/load-learned`, { body: {}, method: 'POST', token: colleague.token })
  const secondRunId = await runRecalls(prisma, model, scope, ownerToken, installer, installedId)
  const memoriesAfter = await prisma.thought.count({ where: { ownerId: installedId,
    metadata: { path: ['memory_origin'], equals: 'agent_store_install' } } })
  assert.equal(memoriesAfter, 1, 'retry and the second run do not file an install seed twice')
  const publicSubmission = await publish(publisher, source.id, ownerToken, 'global')
  await invisible(publicSubmission.slug, outsider.token, items.items[0].id)
  const reviewPerson = await openPerson(browser, reviewer.token, SHOTS, 'reviewer')
  people.push(reviewPerson)
  const review = await call(`/api/agent-store/review/${publicSubmission.versionId}`, { token: reviewer.token })
  await approve(reviewPerson, publicSubmission.versionId, review.items)
  await eventually(async () => {
    const published = await call(`/api/agent-store/listings/${publicSubmission.slug}`, { token: outsider.token })
    assert.equal(published.audience, 'global')
  })
  const otherPerson = await openPerson(browser, outsider.token, SHOTS, 'other-org')
  people.push(otherPerson)
  // The second hire is just for the person, so the walk covers both answers to "who will it work for".
  const otherAgentId = await install(otherPerson, publicSubmission.slug, 'Other Handover', 'me')
  await verifyInstall(prisma, otherAgentId, otherScope, outsider.id, publicSubmission.versionId, outsider.token,
    'private')
  assert.notEqual(installedId, otherAgentId)
  assert.equal((await prisma.agentListingVersion.findUniqueOrThrow({ where: { id: publicSubmission.versionId } }))
    .status, 'published')
  for (const entry of people) assert.deepEqual(entry.errors, [], 'no browser page errors')
  evidence.persisted = { installedId, listingId: listing.id, memoryId, otherAgentId, runId, secondRunId,
    teamVersionId: teamPublished.versionId, publicVersionId: publicSubmission.versionId }
  evidence.status = 'passed'
  console.log('agent-store-real: row 30 passed; sibling-team and other-org negative reads passed')
  console.log(`agent-store-real: evidence ${SHOTS}`)
} catch (error) {
  evidence.status = 'failed'
  evidence.error = String(error)
  for (const [index, entry] of people.entries()) await entry.snap(`failure-${index}`).catch(() => undefined)
  throw error
} finally {
  await writeFile(resolve(SHOTS, 'result.json'), `${JSON.stringify(evidence, null, 2)}\n`)
  await writeFile(resolve(SHOTS, 'model-calls.json'), `${JSON.stringify(model.calls, null, 2)}\n`)
  for (const server of [api, admin].filter(Boolean)) {
    await writeFile(resolve(SHOTS, `${server.label}.log`), server.output())
  }
  for (const entry of people) await entry.context.close().catch(() => undefined)
  if (browser) await browser.close()
  await stopProcess(admin)
  await stopProcess(api)
  await model.close()
  await prisma.$disconnect()
}
