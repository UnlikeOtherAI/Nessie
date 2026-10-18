import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { setProductTeamEnablement } from '../src/services/integrations.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('bound team enablement preserves its own product metadata through the actual SQL upsert', async t => {
  const f = await commsSourceFixture(t)
  const slug = `sso-enablement-${randomUUID()}`
  await f.prisma.integratedProduct.create({ data: { slug, name: 'Product test', summary: 'Isolated fixture',
    category: 'development', authMode: 'uoa_sso', defaultInstallState: 'link_only' } })
  t.after(async () => {
    await f.prisma.integratedProduct.delete({ where: { slug } })
    await f.prisma.$disconnect()
  })
  const input = { organizationId: f.org.id, teamId: f.team.id, productSlug: slug, userId: f.people[0]!.id }
  const enabled = await setProductTeamEnablement(f.prisma, { ...input, enabled: true })
  assert.ok(enabled)
  await f.prisma.productTeamEnablement.update({ where: { organizationId_teamId_productSlug: {
    organizationId: f.org.id, teamId: f.team.id, productSlug: slug } },
  data: { metadata: { connectionState: 'configured' } } })
  const disabled = await setProductTeamEnablement(f.prisma, { ...input, enabled: false })
  assert.ok(disabled)
  const stored = await f.prisma.productTeamEnablement.findUniqueOrThrow({ where: {
    organizationId_teamId_productSlug: { organizationId: f.org.id, teamId: f.team.id, productSlug: slug } } })
  assert.equal(stored.enabled, false)
  assert.deepEqual(stored.metadata, { connectionState: 'configured',
    source: 'esc_team_enablement', authority: 'nessie_projection' })
  assert.equal(stored.externalOrgId, f.org.externalOrgId)
  assert.equal(stored.externalTeamId, f.team.externalTeamId)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
})
