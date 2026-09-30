import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'

import { disconnectControlPools, disconnectPrismaClient, getOrgPolicy, getPrismaClient, TeamScopeError,
  type AdmittedAuthControl } from '@nessie/db'
import { freshTeamAuthority, withTeamAuthority, type UoaDelegatedIdentitySettings } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { Client } from 'pg'

import { issueSessionToken } from '../src/auth/session.js'
import { createSessionTeamAdmission } from '../src/services/session-team-admission.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { checkPolicy } from '../../packages/team-admin/src/policy-check.js'
import { NEW_ORGANIZATION_DEFAULT_POLICIES, SELF_HEALING_DEFAULT_POLICIES }
  from '../../packages/team-admin/src/policy-defaults.js'
import { readApplicablePolicyRules } from '../../packages/team-admin/src/policy-access-source.js'

const required = (name: string): string => {
  const value = process.env[name]
  assert.ok(value, `${name} is required; organization policy proof cannot skip.`)
  return value
}

test('inherited organization access policy keeps original Team content and fresh roles on PostgreSQL', async (t) => {
  const url = required('MIGRATION_DATABASE_URL')
  assert.equal(new URL(url).pathname, '/nessie_team_isolation_db_api_0930_5d2d4476')
  assert.equal(new URL(required('DATABASE_URL')).pathname, new URL(url).pathname)
  const fixture = new PrismaClient({ datasources: { db: { url } }, log: [] })
  const offline = new Client(url)
  await offline.connect()
  const db = getPrismaClient({ connectionLimit: 4 })
  const org = await fixture.organization.create({ data: { externalOrgId: randomUUID() } })
  const user = await fixture.user.create({ data: { uoaSub: randomUUID() } })
  const settings: UoaDelegatedIdentitySettings = { authBaseUrl: 'https://uoa-policy-fixture.example',
    sourceDomain: 'nessie-policy-fixture.example', configUrl: 'https://nessie-policy-fixture.example/uoa.json',
    clientSecret: 'fixture-source-secret', kid: 'fixture-policy', privateKeyPem:
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
  let role = 'member'
  let active = true
  const secret = 'fixture-original-policy-session-secret'
  const teams = await Promise.all([0, 1, 2, 3].map(() => fixture.team.create({ data: {
    organizationId: org.id, externalOrgId: org.externalOrgId, externalTeamId: randomUUID(),
  } })))
  const sessions: string[] = []
  const tokens: string[] = []
  const admit = createSessionTeamAdmission(secret, { settings, uoaConfigured: true,
    resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => Response.json({ org: {
      org_id: org.externalOrgId, org_role: role, teams: active ? teams.map((team) => team.externalTeamId) : [],
    } }),
  })
  for (const team of teams) {
    const sid = randomUUID()
    const token = issueSessionToken({ org: org.id, team: team.id, proj: randomUUID(), sub: user.id,
      providerId: 'fixture-uoa', providerType: 'uoa', roles: ['owner'], tv: 0, sg: '0', uoaIdentity: {
        subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!, tokenVersion: 7,
      } }, secret, 300, sid).token
    await fixture.authSession.create({ data: { id: sid, userId: user.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
    await offline.query(`INSERT INTO security.session_authority_bindings(session_id,scope_generation,principal_id,
      subject_version,organization_id,team_id,external_org_id,external_team_id,uoa_subject,uoa_token_version,
      provider_id,evidence_digest,expires_at) VALUES($1,0,$2,0,$3,$4,$5,$6,$7,7,'fixture-uoa',$8,now()+interval '1 hour')`,
    [sid, user.id, org.id, team.id, org.externalOrgId, team.externalTeamId, user.uoaSub,
      createHash('sha256').update(token).digest('hex')])
    sessions.push(sid); tokens.push(token)
  }
  const run = async <T>(index: number, body: () => Promise<T>): Promise<T> =>
    withTeamAuthority((await admit(tokens[index]!)).authority, body)
  const actor = (index: number) => ({ actor: { actorType: 'user' as const, actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: org.id, teamId: teams[index]!.id },
    actionContext: { effectiveUserId: user.id, requestId: randomUUID() } })
  try {
    await t.test('an ordinary first member uses explicit baseline without creating policy or membership rows', async () => {
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'agent', 'view'))).allowed, true)
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'knowledge_page', 'edit'))).allowed, true)
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'agent', 'bind'))).allowed, false)
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'admin', 'admin'))).allowed, false)
      assert.equal(await fixture.policyRule.count({ where: { organizationId: org.id } }), 0)
      assert.equal(await fixture.organizationMember.count({ where: { organizationId: org.id } }), 0)
      await assert.rejects(run(0, () => seedDefaultPolicies(db, org.id, user.id)), TeamScopeError)
    })
    await t.test('existing Team policy suppresses the new-organization baseline without reading sibling rules',
      async () => {
        const row = await fixture.policyRule.create({ data: {
          organizationId: org.id, teamId: teams[1]!.id, isolationState: 'active', dataKind: 'TEAM_POLICY',
          scope: 'team', scopeId: teams[1]!.id, resourceType: 'channel', action: 'view', effect: 'deny',
          createdBy: user.id,
        } })
        try {
          assert.equal((await run(0, () => checkPolicy(db, actor(0), 'agent', 'view'))).allowed, false)
          assert.equal((await run(0, () => readApplicablePolicyRules(db, org.id,
            [teams[1]!.id], ['channel'], ['view']))).length, 0)
        } finally { await fixture.policyRule.delete({ where: { id: row.id } }) }
      })
    await t.test('owner and admin converge on the exact compiled defaults with explicit typed role bindings', async () => {
      role = 'admin'
      const results = await Promise.all([run(0, () => seedDefaultPolicies(db, org.id, user.id)),
        run(1, () => seedDefaultPolicies(db, org.id, user.id))])
      assert.equal(results.reduce((sum, result) => sum + result.rulesCreated, 0),
        NEW_ORGANIZATION_DEFAULT_POLICIES.length)
      const installed = await fixture.policyRule.findMany({ where: { organizationId: org.id },
        include: { bindings: true } })
      assert.deepEqual(new Set(installed.map((rule) => rule.seedKey)),
        new Set(NEW_ORGANIZATION_DEFAULT_POLICIES.map((rule) => rule.seedKey)))
      assert.ok(installed.every((rule) => rule.teamId === null && rule.dataKind === 'ORG_ACCESS_POLICY'
        && rule.createdBy === user.id && rule.bindings.every((binding) =>
          ['owner', 'admin', 'member'].includes(binding.actorId))))
      for (const currentRole of ['owner', 'admin']) {
        role = currentRole
        assert.equal((await run(0, () => checkPolicy(db, actor(0), 'admin', 'admin'))).allowed, true)
        assert.equal((await run(0, () => checkPolicy(db, actor(0), 'agent', 'bind'))).allowed, true)
      }
      role = 'member'
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'admin', 'admin'))).allowed, false)
      const result = await run(0, async () => getOrgPolicy().getEffectiveOrgPolicy((await freshTeamAuthority()).control,
        { purpose: 'access_decisions', resourceTypes: ['agent', 'admin'], actions: ['view', 'admin'] })) as {
          baseline: boolean; decisions: Array<Record<string, unknown>>
        }
      assert.deepEqual(Object.keys(result).sort(), ['baseline', 'decisions'])
      assert.ok(result.decisions.every((decision) =>
        Object.keys(decision).sort().join(',') === 'action,resourceType,verdict'))
      assert.equal(result.baseline, false)
      assert.equal(JSON.stringify(result).includes(user.id), false)
      assert.equal(JSON.stringify(result).includes(teams[1]!.id), false)
    })
    await t.test('private Team rules and injected sibling scope IDs cannot cross the selected Team', async () => {
      const rows = await Promise.all([0, 1].map((index) => fixture.policyRule.create({ data: {
        organizationId: org.id, teamId: teams[index]!.id, isolationState: 'active', dataKind: 'TEAM_POLICY',
        scope: 'team', scopeId: teams[index]!.id, resourceType: 'channel', action: 'view', effect: 'deny',
        createdBy: user.id, bindings: { create: { organizationId: org.id, teamId: teams[index]!.id,
          isolationState: 'active', dataKind: 'TEAM_BINDING', actorType: 'role', actorId: 'member' } },
      } })))
      const visible = await run(0, () => readApplicablePolicyRules(db, org.id,
        teams.map((team) => team.id), ['channel'], ['view']))
      assert.ok(visible.some((rule) => rule.id === rows[0]!.id))
      assert.ok(visible.every((rule) => rule.id !== rows[1]!.id))
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'channel', 'view'))).reasonCode, 'EXPLICIT_DENY')
      role = 'admin'
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'channel', 'view'))).allowed, true)
      await fixture.policyRule.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } })
    })
    await t.test('owner and admin share inherited denies and approval conditions without receiving org rows',
      async () => {
        const row = await fixture.policyRule.create({ data: {
          organizationId: org.id, teamId: null, isolationState: 'active', dataKind: 'ORG_ACCESS_POLICY',
          scope: 'organization', scopeId: org.id, resourceType: 'tool', action: 'invoke', effect: 'allow',
          priority: 1, conditions: { requiresApproval: true, approvalActionType: 'tool.invoke', reviewMode: 'auto' },
          createdBy: user.id, bindings: { create: { organizationId: org.id, teamId: null,
            isolationState: 'active', dataKind: 'ORG_ACCESS_BINDING', actorType: 'role', actorId: 'owner' } },
        } })
        const later = await fixture.policyRule.create({ data: {
          organizationId: org.id, teamId: null, isolationState: 'active', dataKind: 'ORG_ACCESS_POLICY',
          scope: 'organization', scopeId: org.id, resourceType: 'tool', action: 'invoke', effect: 'allow',
          priority: 20, createdBy: user.id, bindings: { create: { organizationId: org.id, teamId: null,
            isolationState: 'active', dataKind: 'ORG_ACCESS_BINDING', actorType: 'role', actorId: 'owner' } },
        } })
        try {
          for (const currentRole of ['owner', 'admin']) {
            role = currentRole
            const decision = await run(0, () => checkPolicy(db, actor(0), 'tool', 'invoke'))
            assert.equal(decision.reasonCode, 'APPROVAL_REQUIRED')
            assert.equal(decision.approvalActionType, 'tool.invoke')
            assert.equal(decision.policyRuleId, undefined)
          }
          await fixture.policyRule.update({ where: { id: row.id }, data: { effect: 'deny', conditions: null } })
          for (const currentRole of ['owner', 'admin']) {
            role = currentRole
            assert.equal((await run(0, () => checkPolicy(db, actor(0), 'tool', 'invoke'))).reasonCode,
              'EXPLICIT_DENY')
          }
          await fixture.policyRule.update({ where: { id: row.id }, data: { effect: 'allow', conditions: {
            timeWindow: { startHour: 0, endHour: 23, daysOfWeek: [] },
          } } })
          await fixture.policyRule.delete({ where: { id: later.id } })
          assert.equal((await run(0, () => checkPolicy(db, actor(0), 'tool', 'invoke'))).allowed, false)
          for (const conditions of [{ ipRanges: [] }, { maxUsagePerHour: 1 },
            { timeWindow: { startHour: 24, endHour: 12, daysOfWeek: [0] } },
            { approvalActionType: 'caller.unapproved' }, { requiresApproval: 'yes' }]) {
            await fixture.policyRule.update({ where: { id: row.id }, data: { conditions } })
            await assert.rejects(run(0, () => checkPolicy(db, actor(0), 'tool', 'invoke')), { code: '42501' })
          }
        } finally {
          await fixture.policyRule.deleteMany({ where: { id: { in: [row.id, later.id] } } })
          role = 'admin'
        }
      })
    await t.test('self-healing defaults repair only their keys and never resurrect removed new-only rules', async () => {
      await fixture.policyRule.deleteMany({ where: { organizationId: org.id,
        seedKey: { in: ['default:channel:view:allow:*', 'default:knowledge_page:edit:allow:*'] } } })
      await run(0, () => seedDefaultPolicies(db, org.id, user.id))
      const keys = new Set((await fixture.policyRule.findMany({ where: { organizationId: org.id },
        select: { seedKey: true } })).map((rule) => rule.seedKey))
      assert.equal(keys.has('default:channel:view:allow:*'), false)
      assert.ok(SELF_HEALING_DEFAULT_POLICIES.every((rule) => keys.has(rule.seedKey)))
      role = 'member'
      assert.equal((await run(0, () => checkPolicy(db, actor(0), 'channel', 'view'))).allowed, false)
    })
    await t.test('fresh role and membership losses defeat earlier owner claims and copied controls', async () => {
      role = 'admin'
      const original = (await admit(tokens[0]!)).authority
      role = 'member'
      await assert.rejects(withTeamAuthority(original, () => seedDefaultPolicies(db, org.id, user.id)),
        TeamScopeError)
      active = false
      await assert.rejects(withTeamAuthority(original, () => checkPolicy(db, actor(0), 'agent', 'view')))
      active = true
      const forgedActor = actor(0)
      forgedActor.actor.actorId = randomUUID()
      await assert.rejects(run(0, () => checkPolicy(db, forgedActor, 'agent', 'view')), TeamScopeError)
      await run(0, async () => {
        const cap = (await freshTeamAuthority()).control
        await assert.rejects(getOrgPolicy().getEffectiveOrgPolicy({ ...cap } as AdmittedAuthControl,
          { purpose: 'access_decisions', resourceTypes: ['agent'], actions: ['view'] }), TeamScopeError)
        for (const input of [{ organizationId: randomUUID() }, { teamId: teams[1]!.id },
          { scopeIds: [teams[1]!.id] }]) {
          await assert.rejects(getOrgPolicy().getEffectiveOrgPolicy(cap,
            { purpose: 'access_decisions', resourceTypes: ['agent'], actions: ['view'], ...input }), { code: '42501' })
        }
      })
    })
    await t.test('a held organization lock rechecks the original SID generation before any default writes', async () => {
      role = 'admin'
      const locker = new Client(url)
      await locker.connect()
      try {
        await locker.query('BEGIN')
        await locker.query("SELECT pg_advisory_xact_lock(hashtextextended('policy-seed:'||$1,0))", [org.id])
        const pending = run(3, () => seedDefaultPolicies(db, org.id, user.id))
        const outcome = pending.then(() => ({ ok: true }), () => ({ ok: false }))
        const deadline = Date.now() + 3000
        let waiting = false
        while (Date.now() < deadline) {
          const result = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
            WHERE NOT l.granted AND l.locktype='advisory' AND a.datname=current_database()
             AND a.query LIKE '%policy_ensure_organization_defaults%') AS waiting`)
          if (result.rows[0].waiting) { waiting = true; break }
          await new Promise((resolve) => setTimeout(resolve, 25))
        }
        assert.equal(waiting, true)
        await offline.query('UPDATE public.auth_sessions SET scope_generation=1 WHERE id=$1', [sessions[3]])
        await locker.query('COMMIT')
        assert.deepEqual(await outcome, { ok: false })
      } finally { await locker.query('ROLLBACK').catch(() => {}); await locker.end() }
    })
    await t.test('all five login classes lack raw org rows, private helpers and unsigned installer access', async () => {
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client(required(variable))
        await client.connect()
        try {
          await assert.rejects(client.query('SELECT security.original_policy_source()'), { code: '42501' })
          await assert.rejects(client.query('SELECT security.default_access_rule_manifest()'), { code: '42501' })
          await assert.rejects(client.query("SELECT security.policy_ensure_organization_defaults('{}'::jsonb)"),
            { code: '42501' })
          const rows = await client.query('SELECT id FROM public.policy_rules').catch((error: { code: string }) => {
            assert.equal(error.code, '42501'); return { rows: [] }
          })
          assert.equal(rows.rows.length, 0)
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok',
            [variable === 'DATABASE_URL' ? 'nessie_runtime' : `nessie_${variable.split('_')[0]!.toLowerCase()}_control`]))
            .rows[0].ok, true)
        } finally { await client.end() }
      }
    })
  } finally {
    await Promise.all([fixture.$disconnect(), offline.end(), disconnectPrismaClient(), disconnectControlPools()])
  }
})
