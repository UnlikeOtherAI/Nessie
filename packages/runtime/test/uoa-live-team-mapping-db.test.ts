import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'

import { resolveLiveEntitlements, type UoaLiveEntitlementsPrisma } from '../src/uoa-live-entitlements.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('fresh UOA roster maps only exact ordinary bindings; hidden homes retain their real team', async t => {
  const prisma = new PrismaClient()
  const externalOrgId = `mapping-${randomUUID()}`
  const org = await prisma.organization.create({ data: { name: 'Live team mapping', externalOrgId } })
  const otherOrg = await prisma.organization.create({ data: { name: 'Other live mapping',
    externalOrgId: `${externalOrgId}-other` } })
  t.after(async () => {
    try {
      await prisma.organization.deleteMany({ where: { id: { in: [org.id, otherOrg.id] } } })
    } finally { await prisma.$disconnect() }
  })
  const team = async (name: string, options: {
    organizationId?: string; externalOrg?: string | null; systemManaged?: boolean; organizationWide?: boolean
  } = {}) => {
    const project = await prisma.project.create({ data: {
      name, organizationId: options.organizationId ?? org.id,
    } })
    const row = await prisma.team.create({ data: {
      name, projectId: project.id, externalTeamId: `${externalOrgId}-${name}`,
      externalOrgId: options.externalOrg === undefined ? externalOrgId : options.externalOrg,
      systemManaged: options.systemManaged ?? false, organizationWide: options.organizationWide ?? false,
    } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: row.id } })
    return row
  }
  const ordinary = await team('ordinary')
  const flagged = await team('flagged', { organizationWide: true })
  const mismatchedExternal = await team('wrong-external-org', { externalOrg: otherOrg.externalOrgId })
  const mismatchedLocal = await team('wrong-local-org', { organizationId: otherOrg.id })
  const unbound = await team('unbound', { externalOrg: null })
  const invalidSystemBinding = await team('system-binding', { systemManaged: true })
  const home = await prisma.team.create({ data: {
    name: 'Hidden home', projectId: ordinary.projectId, systemManaged: true,
  } })
  const channel = await prisma.channel.create({ data: {
    label: 'Personal home', organizationId: org.id, projectId: ordinary.projectId, teamId: home.id, type: 'dm',
  } })
  const identity = { organizationId: externalOrgId, subject: `subject-${randomUUID()}`,
    teamId: ordinary.externalTeamId!, tokenVersion: 4 }
  // Only the stable account-link delegate is synthetic. Both tenant bindings and
  // all team/home predicates execute against PostgreSQL; no fake interprets SQL.
  const database: UoaLiveEntitlementsPrisma = {
    organization: prisma.organization, organizationMember: prisma.organizationMember, team: prisma.team,
    productAccountLink: { findUnique: async () => ({ status: 'linked', uoaSub: identity.subject,
      uoaTokenVersion: 4, activeOrgId: externalOrgId, activeTeamId: identity.teamId }) } as never,
  }
  const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
    .export({ format: 'pem', type: 'pkcs1' }).toString()
  let roster = [ordinary, mismatchedExternal, mismatchedLocal, unbound, invalidSystemBinding]
    .map(row => row.externalTeamId!)
  let reads = 0
  const deps = {
    settings: { authBaseUrl: 'https://uoa.example.test', clientSecret: 'synthetic',
      configUrl: 'https://nessie.example.test/config', kid: 'mapping', privateKeyPem,
      sourceDomain: 'nessie.example.test' },
    resolveHost: async () => ['8.8.8.8'] as never,
    fetchImpl: (async (_url: unknown, init: RequestInit | undefined) => {
      reads += 1
      assert.ok(new Headers(init?.headers).get('x-uoa-subject-assertion'))
      return new Response(JSON.stringify({ org: { org_id: externalOrgId, org_role: 'owner', teams: roster },
        team_directory: [{ team_id: flagged.externalTeamId }] }), { status: 200 })
    }) as never,
  }
  const input = { organizationId: org.id, userId: randomUUID(), uoaIdentity: identity }
  const ids = async (background = false) => {
    const result = await resolveLiveEntitlements(database, background
      ? { organizationId: org.id, userId: input.userId, allowStoredIdentity: true } : input, deps)
    assert.equal(result.kind, 'uoa')
    return result.kind === 'uoa' ? [...result.teamIds].sort() : []
  }
  assert.deepEqual(await ids(), [ordinary.id], 'owner role, display flag and directory do not grant membership')
  assert.equal(await prisma.channel.count({ where: {
    id: channel.id, organizationId: org.id, ...channelInTeamWhere(ordinary.id),
  } }), 1, 'the admitted real team still owns its hidden home')
  roster.push(flagged.externalTeamId!)
  assert.deepEqual(await ids(), [ordinary.id, flagged.id].sort(), 'a flagged team requires actual membership too')
  roster = [ordinary.externalTeamId!]
  assert.deepEqual(await ids(), [ordinary.id], 'a later read cannot retain the removed flagged membership')
  assert.deepEqual(await ids(true), [ordinary.id], 'explicit background rechecks use the same exact mapping')
  roster = []
  assert.deepEqual(await ids(), [], 'an empty live roster grants no local flag or system home')
  assert.equal(reads, 5, 'separate decisions each read fresh canonical UOA data')
})
