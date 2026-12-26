import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { AGENT_PAIRING_SETTING_KEY, type AuthorizedActionContext, type UoaSessionIdentity } from '@nessie/schemas'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'

import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { agentConnectionTeams } from '../src/services/mcp-agent/agent-teams.js'

const USER = '81000000-0000-4000-8000-000000000001'
const CREDENTIAL = '81000000-0000-4000-8000-000000000002'
const GRANT_ID = '81000000-0000-4000-8000-000000000003'
const EXTRA_GRANT_ID = '81000000-0000-4000-8000-000000000004'
const KEY = 'synthetic-standing-discovery-encryption-key-for-test'

const ORGS = {
  home: { id: '82000000-0000-4000-8000-000000000001', ext: 'uoa-org-home', project: '83000000-0000-4000-8000-000000000001', team: '84000000-0000-4000-8000-000000000001', extTeam: 'uoa-team-home', name: 'UnlikeOtherAI' },
  erp: { id: '82000000-0000-4000-8000-000000000002', ext: 'uoa-org-erp', project: '83000000-0000-4000-8000-000000000002', team: '84000000-0000-4000-8000-000000000002', extTeam: 'uoa-team-erp', name: 'Nové ERP' },
  print: { id: '82000000-0000-4000-8000-000000000003', ext: 'uoa-org-print', project: '83000000-0000-4000-8000-000000000003', team: '84000000-0000-4000-8000-000000000003', extTeam: 'uoa-team-print', name: 'Image-print' },
  paused: { id: '82000000-0000-4000-8000-000000000004', ext: 'uoa-org-paused', project: '83000000-0000-4000-8000-000000000004', team: '84000000-0000-4000-8000-000000000004', extTeam: 'uoa-team-paused', name: 'Paused Demo' },
  separate: { id: '82000000-0000-4000-8000-000000000005', ext: 'uoa-org-separate', project: '83000000-0000-4000-8000-000000000005', team: '84000000-0000-4000-8000-000000000005', extTeam: 'uoa-team-separate', name: 'Separate SSO' },
} as const
const ALL_ORGS = Object.values(ORGS)

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = {
  authBaseUrl: 'https://uoa.test',
  clientSecret: 'synthetic-secret',
  configUrl: 'https://nessie.test/uoa/config.jwt',
  kid: 'standing-test-key',
  sourceDomain: 'nessie.test',
  privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
}

const standingIdentity: UoaSessionIdentity = {
  subject: 'person-sub',
  organizationId: ORGS.home.ext,
  teamId: ORGS.home.extTeam,
  tokenVersion: 5,
  assuranceCredentialId: GRANT_ID,
}

const separateIdentity: UoaSessionIdentity = {
  subject: 'person-sub',
  organizationId: ORGS.separate.ext,
  teamId: ORGS.separate.extTeam,
  tokenVersion: 5,
  assuranceCredentialId: EXTRA_GRANT_ID,
}

const createFixture = async (options: {
  allTeams: boolean
  includeSeparate?: boolean
  billingPausedExternalOrgs?: Set<string>
}) => {
  const pausedOrgIds = new Set<string>([ORGS.paused.id])
  const blockedOrgIds: string[] = []
  const admitted: AuthorizedActionContext[] = []
  const renewedTargets: string[] = []
  const billingCheckedOrgs: string[] = []
  const expiresAt = new Date(Date.now() + 60_000)

  const standingProof = {
    id: GRANT_ID,
    kind: 'agent_grant',
    allTeams: options.allTeams,
    agentGrantRequestId: 'standing-req',
    assuranceId: 'agent_grant:standing-req',
    clientDomain: settings.sourceDomain,
    subject: 'person-sub',
    organizationId: ORGS.home.ext,
    teamId: ORGS.home.extTeam,
    tokenVersion: 5,
    revokedAt: null,
    expiresAt,
    ...encryptWithKeyRing(toEncryptionKeyRing(KEY), 'uoa.assurance', 'standing-handle'),
  }
  const separateProof = {
    id: EXTRA_GRANT_ID,
    kind: 'agent_grant',
    allTeams: false,
    agentGrantRequestId: 'separate-req',
    assuranceId: 'agent_grant:separate-req',
    clientDomain: settings.sourceDomain,
    subject: 'person-sub',
    organizationId: ORGS.separate.ext,
    teamId: ORGS.separate.extTeam,
    tokenVersion: 5,
    revokedAt: null,
    expiresAt,
    ...encryptWithKeyRing(toEncryptionKeyRing(KEY), 'uoa.assurance', 'separate-handle'),
  }

  const teamRows = ALL_ORGS.map(entry => ({
    id: entry.team,
    name: entry.name,
    externalOrgId: entry.ext,
    externalTeamId: entry.extTeam,
    projectId: entry.project,
    systemManaged: false,
    project: { deletedAt: null, archivedAt: null, organizationId: entry.id },
  }))

  const prisma = {
    agentAccessCredential: {
      updateMany: async () => ({ count: 1 }),
      count: async ({ where }: { where: { blockedOrgIds?: { has: string } } }) =>
        where.blockedOrgIds?.has && blockedOrgIds.includes(where.blockedOrgIds.has) ? 1 : 0,
    },
    agentAccessCredentialTeam: {
      findMany: async () => options.includeSeparate
        ? [{ projectId: ORGS.separate.project, teamId: ORGS.separate.team, uoaIdentity: separateIdentity }]
        : [],
      findUnique: async ({ where }: { where: { credentialId_teamId: { teamId: string } } }) =>
        options.includeSeparate && where.credentialId_teamId.teamId === ORGS.separate.team
          ? { projectId: ORGS.separate.project, teamId: ORGS.separate.team, uoaIdentity: separateIdentity }
          : null,
    },
    scopedSetting: {
      findMany: async ({ where }: { where: { organizationId: string; key: string | { in: string[] } } }) => {
        const keys = typeof where.key === 'string' ? [where.key] : where.key.in
        return keys.includes(AGENT_PAIRING_SETTING_KEY) && pausedOrgIds.has(where.organizationId)
          ? [{
            key: AGENT_PAIRING_SETTING_KEY,
            scope: 'organization',
            locked: true,
            value: { allowed: false },
            organizationId: where.organizationId,
          }]
          : []
      },
    },
    organization: {
      findMany: async ({ where }: { where: { externalOrgId: { in: string[] } } }) =>
        ALL_ORGS.filter(entry => where.externalOrgId.in.includes(entry.ext))
          .map(entry => ({ id: entry.id, externalOrgId: entry.ext })),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const entry = ALL_ORGS.find(candidate => candidate.id === where.id)
        return entry ? { externalOrgId: entry.ext } : null
      },
    },
    team: {
      findMany: async ({ where }: { where: { id?: { in: string[] }; externalTeamId?: { in: string[] } } }) =>
        teamRows.filter(row =>
          (where.id?.in ? where.id.in.includes(row.id) : true)
          && (where.externalTeamId?.in ? where.externalTeamId.in.includes(row.externalTeamId) : true)),
      findUnique: async ({ where }: { where: { id: string } }) =>
        teamRows.find(row => row.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { id?: string; externalTeamId?: string } }) =>
        teamRows.find(row =>
          (where.id ? row.id === where.id : true)
          && (where.externalTeamId ? row.externalTeamId === where.externalTeamId : true)) ?? null,
    },
    teamMember: { findUnique: async () => null },
    teamSectionRule: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    projectMember: { findUnique: async () => null },
    user: { findUnique: async () => ({ tokenVersion: 5, uoaSub: 'person-sub' }) },
    uoaAssuranceCredential: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === GRANT_ID ? standingProof : where.id === EXTRA_GRANT_ID ? separateProof : null,
      updateMany: async () => ({ count: 1 }),
    },
  } as unknown as PrismaClient

  const actor: AuthorizedActionContext = {
    actionContext: { requestId: 'standing-test', agentCredentialId: CREDENTIAL, uoaIdentity: standingIdentity },
    actor: { actorType: 'user', actorId: USER, roles: ['owner'] },
    tenant: { organizationId: ORGS.home.id, projectId: ORGS.home.project, teamId: ORGS.home.team },
  }

  const app = Fastify()
  app.addHook('preHandler', async request => {
    request.actorContext = actor
    request.agentCredential = {
      id: CREDENTIAL,
      organizationId: ORGS.home.id,
      userId: USER,
      projectId: ORGS.home.project,
      teamId: ORGS.home.team,
      uoaIdentity: standingIdentity,
      scopes: ['boards_read'],
      allTeams: options.allTeams,
      hasAdditionalTeams: options.includeSeparate === true,
      reachedOrgIds: [],
      blockedOrgIds,
    } as never
  })
  if (options.billingPausedExternalOrgs) {
    const pausedBilling = options.billingPausedExternalOrgs
    registerBillingAccessHook(app, prisma, {
      readAccess: async (_db, subjectActor) => {
        const extOrg = subjectActor.actionContext.uoaIdentity!.organizationId
        billingCheckedOrgs.push(extOrg)
        const allowed = !pausedBilling.has(extOrg)
        return {
          schema_version: 1,
          generated_at: new Date().toISOString(),
          subject: {
            product: 'nessie',
            organisation_id: extOrg,
            team_id: subjectActor.actionContext.uoaIdentity!.teamId,
            user_id: subjectActor.actionContext.uoaIdentity!.subject,
          },
          can_manage_billing: false,
          access: { allowed, status: allowed ? 'paid' : 'payment_required', deadline: null },
          consumables: { available: allowed },
        }
      },
    })
  }

  registerMcpEndpointRoutes(app, {
    prisma,
    authorizeUoa: async () => ({ status: 'forbidden' }),
    config: { mode: 'local', api: { publicUrl: 'https://nessie.test', mcpAliasOrigins: [] } },
    isProjectAccessibleToActor: async context => {
      admitted.push(context)
      return false
    },
  } as unknown as RouteDeps, undefined, undefined, undefined, undefined, {
    apiPublicUrl: 'https://nessie.test',
    encryptionKeyRing: KEY,
    assuranceResolver: createUoaAssuranceResolver(prisma, KEY),
    settings,
    request: {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          list_teams?: boolean
          target?: { org_id: string; team_id: string }
        }
        if (body.list_teams) {
          return Response.json({
            idle_expires_at: expiresAt.toISOString(),
            expires_at: expiresAt.toISOString(),
            teams: [ORGS.home, ORGS.erp, ORGS.print, ORGS.paused].map(entry => ({
              org_id: entry.ext,
              team_id: entry.extTeam,
              name: entry.name,
            })),
          })
        }
        const isSeparate = url.pathname.includes('separate-handle')
        const orgId = isSeparate ? ORGS.separate.ext : (body.target?.org_id ?? ORGS.home.ext)
        const teamId = isSeparate ? ORGS.separate.extTeam : (body.target?.team_id ?? ORGS.home.extTeam)
        renewedTargets.push(`${orgId}:${teamId}`)
        return Response.json({
          idle_expires_at: expiresAt.toISOString(),
          expires_at: expiresAt.toISOString(),
          org: { org_id: orgId, org_role: 'member', teams: [teamId], team_roles: { [teamId]: 'member' } },
        })
      },
    },
  })

  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const send = async (payload: unknown, path = '/mcp') => {
    const response = await fetch(`${origin}${path}`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-06-18',
        connection: 'close',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    })
    const raw = await response.text()
    return { status: response.status, raw }
  }
  const rpc = async (method: string, params: Record<string, unknown> = {}, path = '/mcp') => {
    const { status, raw } = await send({ jsonrpc: '2.0', id: 1, method, params }, path)
    assert.equal(status, 200, raw)
    const data = raw.split('\n').find(line => line.startsWith('data: '))
    assert.ok(data, raw)
    return JSON.parse(data.slice(6)).result
  }

  return { app, send, rpc, admitted, renewedTargets, billingCheckedOrgs, pausedOrgIds, blockedOrgIds }
}

test('all-teams connection discovers eligible cross-org teams, filters paused/blocked orgs, supports batches and isolates targets', async t => {
  const f = await createFixture({ allTeams: true })
  t.after(() => f.app.close())

  // Positive: UnlikeOtherAI, Nové ERP and Image-print are listed; org-paused Demo is excluded.
  const listResult = await f.rpc('tools/call', { name: 'nessie_team_list', arguments: {} })
  assert.equal(listResult.isError, false)
  const listed = JSON.parse(listResult.content[0].text)
  assert.equal(listed.teamAccess, 'all')
  assert.deepEqual(listed.teams, [
    { home: true, id: ORGS.home.extTeam, name: 'UnlikeOtherAI' },
    { home: false, id: ORGS.erp.extTeam, name: 'Nové ERP' },
    { home: false, id: ORGS.print.extTeam, name: 'Image-print' },
  ])

  // Positive: batched JSON-RPC nessie_team_list returns the same eligible teams instead of [].
  const batch = await f.send([{ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'nessie_team_list', arguments: {} } }])
  assert.equal(batch.status, 200, batch.raw)
  const batchLine = batch.raw.split('\n').find(line => line.startsWith('data: '))
  assert.ok(batchLine, batch.raw)
  const batchJson = JSON.parse(batchLine.slice(6))
  const batchEntry = Array.isArray(batchJson) ? batchJson[0] : batchJson
  assert.deepEqual(JSON.parse(batchEntry.result.content[0].text), listed)

  // Negative: missing teamId is refused rather than silently defaulting to home team.
  const omitted = await f.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', arguments: { projectId: ORGS.erp.project } },
  })
  assert.equal(omitted.isError, true)
  assert.equal(JSON.parse(omitted.content[0].text).code, 'TEAM_REQUIRED')

  // Positive: each authorized team is independently selectable and isolated to its own org/team context.
  for (const target of [ORGS.erp, ORGS.print, ORGS.home]) {
    const res = await f.rpc('tools/call', {
      name: 'nessie_tool_run_read',
      arguments: { name: 'nessie_board_list', teamId: target.extTeam, arguments: { projectId: target.project } },
    })
    assert.equal(JSON.parse(res.content[0].text).error, 'Project not found, or not one this account can reach.')
    const last = f.admitted.at(-1)!
    assert.equal(last.tenant.organizationId, target.id)
    assert.equal(last.tenant.teamId, target.team)
    assert.equal(last.actionContext.uoaIdentity?.organizationId, target.ext)
    assert.equal(last.actionContext.uoaIdentity?.teamId, target.extTeam)
  }

  // Negative: paused org cannot be targeted even when its team id is passed explicitly.
  const pausedCall = await f.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.paused.extTeam, arguments: { projectId: ORGS.paused.project } },
  })
  assert.equal(pausedCall.isError, true)
  assert.equal(JSON.parse(pausedCall.content[0].text).code, 'TEAM_NOT_CONNECTED')

  // Negative: blocking an org removes its team from discovery and admission while keeping others working.
  f.blockedOrgIds.push(ORGS.print.id)
  const afterBlock = JSON.parse((await f.rpc('tools/call', { name: 'nessie_team_list', arguments: {} })).content[0].text)
  assert.deepEqual(afterBlock.teams.map((team: { id: string }) => team.id), [ORGS.home.extTeam, ORGS.erp.extTeam])
  const blockedCall = await f.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.print.extTeam, arguments: { projectId: ORGS.print.project } },
  })
  assert.equal(blockedCall.isError, true)
  assert.equal(JSON.parse(blockedCall.content[0].text).code, 'TEAM_NOT_CONNECTED')

  // Fixed team URL reports teamAccess: 'fixed' and refuses another team.
  const fixedList = JSON.parse((await f.rpc('tools/call', { name: 'nessie_team_list', arguments: {} },
    `/mcp/teams/${ORGS.erp.extTeam}`)).content[0].text)
  assert.equal(fixedList.teamAccess, 'fixed')
  assert.deepEqual(fixedList.teams.map((team: { id: string }) => team.id), [ORGS.erp.extTeam])
})

test('single-team explicit consent reports teamAccess selected and refuses unauthorized sibling teams', async t => {
  const f = await createFixture({ allTeams: false })
  t.after(() => f.app.close())

  const listResult = await f.rpc('tools/call', { name: 'nessie_team_list', arguments: {} })
  assert.equal(listResult.isError, false)
  const listed = JSON.parse(listResult.content[0].text)
  assert.equal(listed.teamAccess, 'selected')
  assert.equal(listed.teams.length, 1)
  assert.equal(listed.teams[0].id, ORGS.home.extTeam)
  assert.equal(listed.teams[0].home, true)

  const forbidden = await f.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.erp.extTeam, arguments: { projectId: ORGS.erp.project } },
  })
  assert.equal(forbidden.isError, true)
  assert.equal(JSON.parse(forbidden.content[0].text).code, 'TEAM_NOT_CONNECTED')
  assert.equal(f.admitted.length, 0)
})

test('agentConnectionTeams degrades gracefully when public team-name lookup is unavailable', async () => {
  const previousBase = process.env.UOA_BASE_URL
  process.env.UOA_BASE_URL = 'http://127.0.0.1:1'
  try {
    const prisma = {
      agentAccessCredentialTeam: { findMany: async () => [] },
      team: {
        findMany: async () => [{
          id: ORGS.home.team,
          name: 'UnlikeOtherAI',
          externalOrgId: ORGS.home.ext,
          externalTeamId: ORGS.home.extTeam,
        }],
      },
    } as unknown as PrismaClient
    const teams = await agentConnectionTeams(prisma, {
      id: CREDENTIAL,
      projectId: ORGS.home.project,
      teamId: ORGS.home.team,
      uoaIdentity: standingIdentity,
    }, true)
    assert.equal(teams.length, 1)
    assert.equal(teams[0]!.publicId, ORGS.home.extTeam)
    assert.equal(teams[0]!.name, ORGS.home.extTeam)
  } finally {
    if (previousBase === undefined) delete process.env.UOA_BASE_URL
    else process.env.UOA_BASE_URL = previousBase
  }
})

test('multi-org MCP enforces billing access on the admitted target organisation, never the home org alone', async t => {
  // Case 1: all-teams connection whose HOME org is paused still reaches an active sibling org.
  const homePaused = await createFixture({ allTeams: true, billingPausedExternalOrgs: new Set([ORGS.home.ext]) })
  t.after(() => homePaused.app.close())
  const listed = JSON.parse((await homePaused.rpc('tools/call', { name: 'nessie_team_list', arguments: {} })).content[0].text)
  assert.deepEqual(listed.teams.map((team: { id: string }) => team.id),
    [ORGS.home.extTeam, ORGS.erp.extTeam, ORGS.print.extTeam])
  const erpRes = await homePaused.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.erp.extTeam, arguments: { projectId: ORGS.erp.project } },
  })
  assert.equal(JSON.parse(erpRes.content[0].text).error, 'Project not found, or not one this account can reach.')
  assert.equal(homePaused.admitted.at(-1)?.tenant.organizationId, ORGS.erp.id)
  const homeBlocked = await homePaused.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.home.extTeam, arguments: { projectId: ORGS.home.project } },
  })
  assert.equal(homeBlocked.isError, true)
  assert.equal(JSON.parse(homeBlocked.content[0].text).code, 'BILLING_ACCESS_REQUIRED')
  assert.equal(homePaused.admitted.length, 1)
  const fixedHome = await homePaused.send({ jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'nessie_board_list', arguments: { projectId: ORGS.home.project } } }, `/mcp/teams/${ORGS.home.extTeam}`)
  assert.equal(fixedHome.status, 402)
  assert.equal(JSON.parse(fixedHome.raw).error.code, 'BILLING_ACCESS_REQUIRED')
  const fixedErp = await homePaused.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', arguments: { projectId: ORGS.erp.project } },
  }, `/mcp/teams/${ORGS.erp.extTeam}`)
  assert.equal(JSON.parse(fixedErp.content[0].text).error, 'Project not found, or not one this account can reach.')

  // Case 2: active HOME org cannot bypass a billing hold on a paused target org.
  const targetPaused = await createFixture({ allTeams: true, billingPausedExternalOrgs: new Set([ORGS.erp.ext]) })
  t.after(() => targetPaused.app.close())
  const blockedErp = await targetPaused.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.erp.extTeam, arguments: { projectId: ORGS.erp.project } },
  })
  assert.equal(blockedErp.isError, true)
  assert.equal(JSON.parse(blockedErp.content[0].text).code, 'BILLING_ACCESS_REQUIRED')
  assert.equal(targetPaused.admitted.length, 0)
  const fixedPausedErp = await targetPaused.send({ jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'nessie_board_list', arguments: { projectId: ORGS.erp.project } } }, `/mcp/teams/${ORGS.erp.extTeam}`)
  assert.equal(fixedPausedErp.status, 402)

  // Case 3: explicit multi-team connection (allTeams: false) enforces target org billing too.
  const multiSelected = await createFixture({
    allTeams: false,
    includeSeparate: true,
    billingPausedExternalOrgs: new Set([ORGS.home.ext]),
  })
  t.after(() => multiSelected.app.close())
  const separateOk = await multiSelected.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.separate.extTeam, arguments: { projectId: ORGS.separate.project } },
  })
  assert.equal(JSON.parse(separateOk.content[0].text).error, 'Project not found, or not one this account can reach.')
  assert.equal(multiSelected.admitted.at(-1)?.tenant.organizationId, ORGS.separate.id)
  const selectedHomeBlocked = await multiSelected.rpc('tools/call', {
    name: 'nessie_tool_run_read',
    arguments: { name: 'nessie_board_list', teamId: ORGS.home.extTeam, arguments: { projectId: ORGS.home.project } },
  })
  assert.equal(selectedHomeBlocked.isError, true)
  assert.equal(JSON.parse(selectedHomeBlocked.content[0].text).code, 'BILLING_ACCESS_REQUIRED')
  const fixedMultiHome = await multiSelected.send({ jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'nessie_board_list', arguments: { projectId: ORGS.home.project } } },
    `/mcp/teams/${ORGS.home.extTeam}`)
  assert.equal(fixedMultiHome.status, 402)
  assert.equal(JSON.parse(fixedMultiHome.raw).error.code, 'BILLING_ACCESS_REQUIRED')

  // Case 4: single-team connection with paused home org returns HTTP 402 at the hook.
  const singlePaused = await createFixture({ allTeams: false, billingPausedExternalOrgs: new Set([ORGS.home.ext]) })
  t.after(() => singlePaused.app.close())
  const singleRes = await singlePaused.send({ jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'nessie_team_list', arguments: {} } })
  assert.equal(singleRes.status, 402)
  assert.equal(JSON.parse(singleRes.raw).error.code, 'BILLING_ACCESS_REQUIRED')
})
