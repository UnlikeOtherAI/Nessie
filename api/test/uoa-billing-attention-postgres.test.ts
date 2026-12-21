import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { visibleUserAlertWhere } from '@nessie/db'
import { getAttentionSummary, listUserAlerts } from '../src/services/alerts.js'
import {
  billingAttentionScopeKey, reconcileUoaBillingAttentionAlerts, reserveUoaBillingAttentionGeneration,
} from '../src/services/uoa-billing-alerts.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('organisation attention orders cross-team API reads, isolates mode and survives last-team removal', async () => {
  const prisma = new PrismaClient()
  const other = new PrismaClient()
  const id = randomUUID()
  const organisationId = 'uoa-org-' + id
  const user = await prisma.user.create({ data: { uoaSub: 'uoa-reader-' + id } })
  const organization = await prisma.organization.create({ data: { name: 'Billing ' + id, externalOrgId: organisationId } })
  const financialScope = { kind: 'organisation' as const, organisation_id: organisationId,
    mode: 'live' as const, revision: 0, epoch: '2026-11-07T00:00:00.000Z' }
  const scope = { organizationId: organization.id, userId: user.id }
  const createTeam = async (name: string) => {
    const project = await prisma.project.create({ data: { organizationId: organization.id, name } })
    return prisma.team.create({ data: { projectId: project.id, name } })
  }
  const actor = (teamId: string) => ({
    actor: { actorId: user.id, actorType: 'user' }, tenant: { organizationId: organization.id, teamId },
    actionContext: { uoaIdentity: { organizationId: organisationId } },
  }) as never
  // The producer/reader UOA decisions are explicit inputs to this persistence
  // test. It exercises real SQL and publication ordering, not the remote issuer.
  const visible = (teamId: string, manager = true, key = billingAttentionScopeKey(financialScope)) =>
    visibleUserAlertWhere({ ...scope, teamId, currentAuthority: {
      ...scope, teamId, organizationRole: 'admin', billingManager: manager, billingScopeKey: key,
    } })
  try {
    const firstTeam = await createTeam('First')
    const secondTeam = await createTeam('Second')
    const first = actor(firstTeam.id)
    const second = actor(secondTeam.id)
    const reservations = await Promise.allSettled([
      reserveUoaBillingAttentionGeneration(prisma, first), reserveUoaBillingAttentionGeneration(other, second),
    ])
    const tickets = reservations.map((result) => {
      assert.equal(result.status, 'fulfilled')
      return result.value
    })
    const [left, right] = tickets
    assert.ok(left !== undefined && right !== undefined && left !== right)
    const old = left < right ? left : right
    const newer = left > right ? left : right
    await reconcileUoaBillingAttentionAlerts(other, second, [], newer, financialScope)
    await reconcileUoaBillingAttentionAlerts(prisma, first,
      [{ event_key: 'old-warning', kind: 'low_credits' }], old, financialScope)
    assert.equal(await prisma.userAlert.count({ where: scope }), 0, 'late older team response cannot restore a warning')

    const seed = await reserveUoaBillingAttentionGeneration(prisma, first)
    const attention = [{ event_key: 'current-warning', kind: 'low_credits' as const }]
    let checks = 0
    let manager = true
    const reader = { ...scope, teamId: secondTeam.id, reader: {
      currentAuthority: { ...scope, teamId: secondTeam.id, organizationRole: 'admin' },
      currentTeamIds: [secondTeam.id],
      loadBillingAuthority: async () => {
        checks++
        return { billingManager: manager, billingScopeKey: billingAttentionScopeKey(financialScope) }
      },
    } }
    assert.equal((await getAttentionSummary(prisma, reader)).unreadCount, 0)
    assert.equal(checks, 0)
    await reconcileUoaBillingAttentionAlerts(prisma, first, attention, seed, financialScope)
    assert.equal((await getAttentionSummary(prisma, reader)).unreadCount, 1)
    manager = false
    assert.equal((await getAttentionSummary(prisma, reader)).unreadCount, 0, 'revocation takes effect immediately')
    assert.equal((await listUserAlerts(prisma, reader)).data.length, 0)
    assert.equal(checks, 3, 'each financial read needs fresh authority')
    manager = true
    const readAt = new Date('2026-11-07T10:00:00.000Z')
    await prisma.userAlert.updateMany({ where: scope, data: { readAt } })
    assert.equal((await getAttentionSummary(prisma, reader)).unreadCount, 0)
    assert.equal((await listUserAlerts(prisma, { ...reader, unreadOnly: true })).data.length, 0)
    assert.equal(checks, 3, 'a read notice cannot affect either unread query')
    assert.equal((await listUserAlerts(prisma, reader)).data.length, 1)
    assert.equal(checks, 4, 'the full list still checks read notices')
    const refresh = await reserveUoaBillingAttentionGeneration(other, second)
    await reconcileUoaBillingAttentionAlerts(other, second, attention, refresh, financialScope)
    const rows = await prisma.userAlert.findMany({ where: scope })
    assert.equal(rows.length, 1, 'one organisation source does not duplicate across actor teams')
    assert.equal(rows[0]?.billingTeamId, null)
    assert.equal(rows[0]?.readAt?.getTime(), readAt.getTime(), 'a refresh preserves read state')
    assert.equal(await prisma.userAlert.count({ where: visible(secondTeam.id) }), 1)
    assert.equal(await prisma.userAlert.count({ where: visible(secondTeam.id, false) }), 0)
    const changedMode = billingAttentionScopeKey({ ...financialScope, mode: 'sandbox', revision: 1 })
    assert.equal(await prisma.userAlert.count({ where: visible(secondTeam.id, true, changedMode) }), 0,
      'a prior-mode warning stays hidden even when the new projection is unavailable')

    const staleClear = await reserveUoaBillingAttentionGeneration(prisma, first)
    const failedLatest = await reserveUoaBillingAttentionGeneration(other, second)
    assert.ok(failedLatest! > staleClear!)
    await reconcileUoaBillingAttentionAlerts(prisma, first, [], staleClear, financialScope)
    assert.equal(await prisma.userAlert.count({ where: scope }), 1, 'a failed newest read retains last known attention')

    await prisma.team.delete({ where: { id: firstTeam.id } })
    await prisma.team.delete({ where: { id: secondTeam.id } })
    assert.equal(await prisma.billingOrganizationAttentionReconciliation.count({ where: scope }), 1)
    assert.equal(await prisma.userAlert.count({ where: scope }), 1, 'organisation delivery metadata survives no-team state')
    const replacement = await createTeam('Replacement')
    assert.equal(await prisma.userAlert.count({ where: visible(replacement.id) }), 1)
    const current = await reserveUoaBillingAttentionGeneration(prisma, actor(replacement.id))
    await reconcileUoaBillingAttentionAlerts(prisma, actor(replacement.id), [], current,
      { ...financialScope, mode: 'sandbox', revision: 1 })
    assert.equal(await prisma.userAlert.count({ where: scope }), 1,
      'confirmed empty in the new mode does not claim an old-mode event has resolved')
    assert.equal(await prisma.userAlert.count({ where: visible(replacement.id, true, changedMode) }), 0)
    const sandbox = { ...financialScope, mode: 'sandbox' as const, revision: 1 }
    const repeated = await reserveUoaBillingAttentionGeneration(prisma, actor(replacement.id))
    await reconcileUoaBillingAttentionAlerts(prisma, actor(replacement.id), attention, repeated, sandbox)
    const separated = await prisma.userAlert.findMany({ where: scope })
    assert.equal(separated.length, 2, 'a repeated source key cannot overwrite a prior-mode event')
    const currentRows = await prisma.userAlert.findMany({ where: visible(replacement.id, true, changedMode) })
    assert.equal(currentRows.length, 1)
    assert.equal(currentRows[0]?.readAt, null, 'prior-mode read state cannot suppress a new-mode notice')
    await prisma.userAlert.updateMany({ where: scope, data: { readAt } })
    await prisma.userAlert.create({ data: { ...scope, kind: 'billing_funding_request',
      eventKey: 'funding-' + id, billingTeamId: replacement.id } })
    const next = { ...scope, teamId: replacement.id, reader: { ...reader.reader,
      currentTeamIds: [replacement.id],
      currentAuthority: { ...reader.reader.currentAuthority, teamId: replacement.id },
    } }
    assert.equal((await getAttentionSummary(prisma, next)).unreadCount, 1)
    manager = false
    assert.equal((await getAttentionSummary(prisma, next)).unreadCount, 0)
    assert.equal(checks, 6, 'funding requests independently require a current manager')
  } finally {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
    await other.$disconnect()
  }
})
