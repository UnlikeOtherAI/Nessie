import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { disconnectControlPools, getOrgPolicy, TeamScopeError, type AdmittedAuthControl } from '@nessie/db'
import { freshTeamAuthority, withTeamAuthority, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; actual catalogue policy proof cannot skip.`)
  return value
}

test('public catalogue restrictions use only original organization policy on restricted PostgreSQL', async (t) => {
  const url = requireIsolatedAuthFixture().migrationUrl
  const offline = new Client(url)
  await offline.connect()
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const settings: UoaDelegatedIdentitySettings = { authBaseUrl: 'https://uoa-catalog-fixture.example',
    sourceDomain: 'nessie-catalog-fixture.example', configUrl: 'https://nessie-catalog-fixture.example/uoa.json',
    clientSecret: 'fixture-original-catalog-secret', kid: 'fixture-catalog', privateKeyPem:
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  try {
    const organizations = await Promise.all([0, 1].map(() =>
      fixture.organization.create({ data: { externalOrgId: randomUUID() } })))
    const user = await fixture.user.create({ data: { uoaSub: randomUUID() } })
    const teams = await Promise.all([0, 1, 2, 3, 4].map((index) => fixture.team.create({ data: {
      organizationId: organizations[index === 2 ? 1 : 0]!.id,
      externalOrgId: organizations[index === 2 ? 1 : 0]!.externalOrgId,
      externalTeamId: randomUUID(),
    } })))
    let role = 'member'
    let active = true
    const secret = 'fixture-original-catalog-session-secret'
    const sessions: string[] = []
    const tokens: string[] = []
    const admitters = teams.map((team) => createSessionTeamAdmission(secret, { settings, uoaConfigured: true,
      resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => Response.json({ org: {
        org_id: team.externalOrgId, org_role: role,
        teams: active ? [team.externalTeamId] : [], team_roles: { [team.externalTeamId!]: 'member' },
      } }),
    }))
    for (const team of teams) {
      assert.ok(team.organizationId, 'The original real Team retains its canonical organization.')
      const sid = randomUUID()
      const token = issueSessionToken({ org: team.organizationId, team: team.id, proj: randomUUID(), sub: user.id,
        providerId: 'fixture-uoa', providerType: 'uoa', roles: ['owner'], tv: 0, sg: '0', uoaIdentity: {
          subject: user.uoaSub!, organizationId: team.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7,
        } }, secret, 300, sid).token
      await fixture.authSession.create({ data: { id: sid, userId: user.id,
        selectedOrganizationId: team.organizationId, selectedTeamId: team.id } })
      await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
        subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
        provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
      [sid, user.id, team.organizationId, team.id, team.externalOrgId, team.externalTeamId, user.uoaSub,
        createHash('sha256').update(token).digest('hex')])
      sessions.push(sid); tokens.push(token)
    }
    const run = async <T>(index: number, body: () => Promise<T>): Promise<T> =>
      withTeamAuthority((await admitters[index]!(tokens[index]!)).authority, body)
    const read = (index: number, ids: string[]) => run(index, async () =>
      getOrgPolicy().getEffectiveOrgPolicy((await freshTeamAuthority()).control,
        { purpose: 'catalog_restrictions', catalogEntryIds: ids }))
    const write = (index: number, id: string, locked: boolean) => run(index, async () =>
      getOrgPolicy().setOrgPublicCatalogRestriction((await freshTeamAuthority()).control,
        { catalogEntryId: id, locked }))
    const publicEntries = await Promise.all([false, true].map((locked) => fixture.mcpCatalogEntry.create({ data: {
      name: `fixture-public-${randomUUID()}`, label: 'Actual public descriptor', description: 'Public metadata fixture',
      protocol: 'http', authMethod: 'none', createdBy: user.id, visibility: 'public', status: 'published', locked,
      dataKind: 'PLATFORM_DESCRIPTOR', isolationState: 'active', controlProvenanceDigest: 'c'.repeat(64),
    } })))
    const privateEntry = await fixture.mcpCatalogEntry.create({ data: { organizationId: organizations[0]!.id,
      teamId: teams[1]!.id, name: `fixture-private-${randomUUID()}`, label: 'Private Team content',
      description: 'Private fixture', protocol: 'http', authMethod: 'none', createdBy: user.id, ownerUserId: user.id,
      visibility: 'private', status: 'draft', dataKind: 'TEAM_CATALOG_ENTRY', isolationState: 'active',
    } })
    const staleEntry = await fixture.mcpCatalogEntry.create({ data: {
      name: `fixture-stale-${randomUUID()}`, label: 'Unproved metadata', description: 'Sealed fixture',
      protocol: 'http', authMethod: 'none', createdBy: user.id, visibility: 'public', status: 'published',
      dataKind: 'PLATFORM_DESCRIPTOR', isolationState: 'sealed',
    } })
    const draftEntry = await fixture.mcpCatalogEntry.create({ data: {
      name: `fixture-draft-${randomUUID()}`, label: 'Unpublished metadata', description: 'Draft fixture',
      protocol: 'http', authMethod: 'none', createdBy: user.id, visibility: 'public', status: 'draft',
      dataKind: 'PLATFORM_DESCRIPTOR', isolationState: 'active', controlProvenanceDigest: 'd'.repeat(64),
    } })
    const target = publicEntries[0]!.id
    const decisions = (ids: string[], locked = false) => ({
      decisions: ids.map((catalogEntryId) => ({ catalogEntryId, locked })),
    })
    const waitForWriter = async () => {
      const deadline = Date.now() + 3000
      while (Date.now() < deadline) {
        const found = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
          WHERE NOT l.granted AND l.locktype='advisory' AND a.datname=current_database()
           AND a.query LIKE '%policy_set_org_public_catalog_restriction%') AS waiting`)
        if (found.rows[0].waiting) return
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      assert.fail('The actual original-source command must wait on its exact advisory lock.')
    }
    await t.test('members read closed Boolean policy metadata; descriptor instance flags remain separate', async () => {
      assert.deepEqual(await read(0, publicEntries.map((entry) => entry.id)),
        decisions(publicEntries.map((entry) => entry.id)))
      await assert.rejects(write(0, target, true), { code: '42501' })
      assert.equal(await fixture.mcpCatalogOrganizationLock.count({
        where: { organizationId: organizations[0]!.id },
      }), 0)
    })
    await t.test('owner and admin set the inherited restriction and idempotently retain the first stable stamp', async () => {
      role = 'owner'
      assert.deepEqual(await write(0, target, true), { catalogEntryId: target, locked: true })
      const first = await fixture.mcpCatalogOrganizationLock.findUniqueOrThrow({ where: {
        organizationId_catalogEntryId: { organizationId: organizations[0]!.id, catalogEntryId: target },
      } })
      assert.equal(first.lockedBy, user.id)
      role = 'admin'
      assert.deepEqual(await write(1, target, true), { catalogEntryId: target, locked: true })
      const repeated = await fixture.mcpCatalogOrganizationLock.findUniqueOrThrow({ where: { id: first.id } })
      assert.deepEqual(repeated, first)
      assert.equal((await fixture.mcpCatalogEntry.findUniqueOrThrow({ where: { id: target } })).locked, false)
    })
    await t.test('the same organization inherits only the Boolean; a different organization sees its own decision', async () => {
      role = 'member'
      assert.deepEqual(await read(1, [target]), decisions([target], true))
      assert.deepEqual(await read(2, [target]), decisions([target]))
    })
    await t.test('private, stale, unpublished and missing entries have the same closed refusal', async () => {
      role = 'admin'
      for (const id of [privateEntry.id, staleEntry.id, draftEntry.id, randomUUID()]) {
        await assert.rejects(read(0, [target, id]), { code: '42501' })
        await assert.rejects(write(0, id, true), { code: '42501' })
      }
    })
    await t.test('input cannot choose another organization, Team, author or raw restriction projection', async () => {
      await run(0, async () => {
        const cap = (await freshTeamAuthority()).control
        for (const extra of [{ organizationId: organizations[1]!.id }, { teamId: teams[1]!.id },
          { lockedBy: randomUUID() }, { include: ['lockedAt'] }]) {
          await assert.rejects(getOrgPolicy().getEffectiveOrgPolicy(cap,
            { purpose: 'catalog_restrictions', catalogEntryIds: [target], ...extra }), { code: '42501' })
          await assert.rejects(getOrgPolicy().setOrgPublicCatalogRestriction(cap,
            { catalogEntryId: target, locked: true, ...extra }), { code: '42501' })
        }
        for (const ids of [[], [target, target], Array.from({ length: 101 }, () => randomUUID()), ['not-a-uuid']]) {
          await assert.rejects(getOrgPolicy().getEffectiveOrgPolicy(cap,
            { purpose: 'catalog_restrictions', catalogEntryIds: ids }), { code: '42501' })
        }
        await assert.rejects(getOrgPolicy().getEffectiveOrgPolicy({ ...cap } as AdmittedAuthControl,
          { purpose: 'catalog_restrictions', catalogEntryIds: [target] }), TeamScopeError)
      })
    })
    await t.test('fresh demotion and live membership loss defeat earlier owner claims', async () => {
      const original = (await admitters[0]!(tokens[0]!)).authority
      role = 'member'
      await assert.rejects(withTeamAuthority(original, async () =>
        getOrgPolicy().setOrgPublicCatalogRestriction((await freshTeamAuthority()).control,
          { catalogEntryId: target, locked: false })), { code: '42501' })
      active = false
      await assert.rejects(withTeamAuthority(original, async () =>
        getOrgPolicy().getEffectiveOrgPolicy((await freshTeamAuthority()).control,
          { purpose: 'catalog_restrictions', catalogEntryIds: [target] })))
      active = true
      assert.deepEqual(await read(0, [target]), decisions([target], true))
    })
    await t.test('admin unlocks idempotently without returning or changing the public descriptor flag', async () => {
      role = 'admin'
      assert.deepEqual(await write(0, target, false), { catalogEntryId: target, locked: false })
      assert.deepEqual(await write(0, target, false), { catalogEntryId: target, locked: false })
      assert.deepEqual(await read(0, [target]), decisions([target]))
      const stillLocked = await fixture.mcpCatalogEntry.findUniqueOrThrow({ where: { id: publicEntries[1]!.id } })
      assert.equal(stillLocked.locked, true)
    })
    await t.test('the existing access_decisions contract stays reachable through its private versioned body', async () => {
      role = 'member'
      assert.deepEqual(await run(0, async () => getOrgPolicy().getEffectiveOrgPolicy(
        (await freshTeamAuthority()).control,
        { purpose: 'access_decisions', resourceTypes: ['agent'], actions: ['view'] })),
      { baseline: true, decisions: [{ resourceType: 'agent', action: 'view', verdict: 'no_match' }] })
    })
    await t.test('generation retirement during an actual lock wait prevents any inherited policy write', async () => {
      role = 'admin'
      const locker = new Client(url)
      await locker.connect()
      try {
        await locker.query('BEGIN')
        await locker.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:catalog-restriction:'||$1||':'||$2,0))",
          [organizations[0]!.id, target])
        const outcome = write(3, target, true).then(() => ({ ok: true }), () => ({ ok: false }))
        await waitForWriter()
        await offline.query('UPDATE public.auth_sessions SET scope_generation=1 WHERE id=$1', [sessions[3]])
        await locker.query('COMMIT')
        assert.deepEqual(await outcome, { ok: false })
        assert.equal(await fixture.mcpCatalogOrganizationLock.count({ where: { organizationId: organizations[0]!.id,
          catalogEntryId: target } }), 0)
      } finally { await locker.query('ROLLBACK').catch(() => {}); await locker.end() }
    })
    await t.test('database time refuses an original source that expires while the actual command waits', async () => {
      const locker = new Client(url)
      await locker.connect()
      try {
        await offline.query("UPDATE security.session_authority_bindings SET expires_at=clock_timestamp()+interval '2200ms' WHERE session_id=$1",
          [sessions[4]])
        await locker.query('BEGIN')
        await locker.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:catalog-restriction:'||$1||':'||$2,0))",
          [organizations[0]!.id, target])
        const outcome = write(4, target, true).then(() => ({ ok: true }), () => ({ ok: false }))
        await waitForWriter()
        await new Promise((resolve) => setTimeout(resolve, 2300))
        await locker.query('COMMIT')
        assert.deepEqual(await outcome, { ok: false })
        assert.equal(await fixture.mcpCatalogOrganizationLock.count({ where: { organizationId: organizations[0]!.id,
          catalogEntryId: target } }), 0)
      } finally { await locker.query('ROLLBACK').catch(() => {}); await locker.end() }
    })
    await t.test('all restricted logins lack raw policy metadata and direct private-helper access', async () => {
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client(required(variable))
        await client.connect()
        try {
          await assert.rejects(client.query('SELECT catalog_entry_id FROM public.mcp_catalog_organization_locks'),
            { code: '42501' })
          await assert.rejects(client.query('SELECT security.catalog_restriction_source()'), { code: '42501' })
          await assert.rejects(client.query('SELECT security.catalog_restriction_public_descriptor($1::uuid)', [target]),
            { code: '42501' })
          await assert.rejects(client.query("SELECT security.policy_access_decisions_v1('{}'::jsonb)"), { code: '42501' })
          await assert.rejects(client.query("SELECT security.policy_set_org_public_catalog_restriction('{}'::jsonb)"),
            { code: '42501' })
          const roleClass = variable === 'DATABASE_URL' ? 'nessie_runtime'
            : `nessie_${variable.split('_')[0]!.toLowerCase()}_control`
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok', [roleClass])).rows[0].ok, true)
        } finally { await client.end() }
      }
    })
  } finally {
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectControlPools()])
  }
})
