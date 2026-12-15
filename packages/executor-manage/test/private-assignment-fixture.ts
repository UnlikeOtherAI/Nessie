import assert from 'node:assert/strict'
import { createPublicKey, generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createExecutor } from '../src/executor-records.js'
import { prepareExecutorSharingPeople } from '../src/executor-sharing-people.js'

const encryption = 'private-assignment-isolated-fixture'
export const assignmentSettings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture',
  privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8', format: 'pem' }).toString() }

const assignmentPublicKey = createPublicKey(assignmentSettings.privateKeyPem)

/** Real empty-mirror tenant and real generic admission/custody, with a signed synthetic UOA transport. */
export const privateAssignmentFixture = async () => {
  if (!process.env.DATABASE_URL) throw new Error('PRIVATE_ASSIGNMENT_REQUIRES_ISOLATED_DATABASE')
  const url = new URL(process.env.DATABASE_URL)
  url.searchParams.set('connection_limit', '6')
  const raw = new PrismaClient({
    datasources: { db: { url: url.toString() } },
    transactionOptions: { maxWait: 20_000, timeout: 30_000 },
  })
  const mirrorRead = () => { throw new Error('BOUND_ASSIGNMENT_READ_LOCAL_MEMBERSHIP') }
  const prisma = raw.$extends({ query: {
    organizationMember: { $allOperations: mirrorRead }, teamMember: { $allOperations: mirrorRead },
    user: { findUnique: ({ args, query }) => {
      assert.equal(Boolean(args.select?.email || args.select?.displayName || args.select?.avatarUrl), false)
      return query(args)
    } },
  } }) as unknown as PrismaClient
  const organizationId = randomUUID(), externalOrgId = randomUUID(), externalTeamId = randomUUID()
  const ownerId = randomUUID(), adminId = randomUUID(), memberId = randomUUID(), otherId = randomUUID()
  const ids = [ownerId, adminId, memberId, otherId]
  const allowed = new Set(ids.slice(0, 3))
  const roles = new Map([[ownerId, 'owner'], [adminId, 'admin'], [memberId, 'member'], [otherId, 'member']])
  const subjects = new Map(ids.map(id => [id, `opaque/${id}`]))
  const proofs = new Map(ids.map(id => [id, randomUUID()]))
  const allProofs = [...proofs.values()]
  await raw.organization.create({ data: { id: organizationId, externalOrgId } })
  await raw.user.createMany({ data: ids.map(id => ({ id, uoaSub: subjects.get(id)! })) })
  const project = await raw.project.create({ data: { name: 'Assignment fixture', organizationId } })
  const team = await raw.team.create({ data: { projectId: project.id, externalOrgId, externalTeamId } })
  for (const id of ids) await raw.uoaAssuranceCredential.create({ data: {
    id: proofs.get(id)!, assuranceId: subjects.get(id)!, subject: subjects.get(id)!, organizationId: externalOrgId,
    familyId: randomUUID(), connectionId: `synthetic-owner/${id}`,
    teamId: externalTeamId, tokenVersion: 1, clientDomain: assignmentSettings.sourceDomain,
    expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `fixture-${id}`),
  } })
  let rosterOverride: Array<Record<string, unknown>> | undefined
  // Each person's UOA token epoch. A proof or grant from an older epoch is refused, as after a
  // sign-out everywhere, a password reset or a 2FA change.
  const tokenVersions = new Map(ids.map(id => [id, 1]))
  const epochs = new Map<string, number>()
  const stale = (userId: string | undefined, tv: unknown) => !userId || Number(tv) < (epochs.get(userId) ?? 0)
  // Agent connection grants this synthetic UOA issued, by handle, and every grant call it saw.
  const grants = new Map<string, { userId: string; tokenVersion: number; revoked: boolean }>()
  const grantCalls: Array<{ path: string; body: Record<string, unknown> }> = []
  const claimsOf = (token: string) => {
    const [header, payload, signature] = token.split('.')
    assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), assignmentPublicKey,
      Buffer.from(signature!, 'base64url')), true)
    return JSON.parse(Buffer.from(payload!, 'base64url').toString()) as { sub: string; tv?: number }
  }
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const grantAnswer = (requestUrl: URL, init?: RequestInit) => {
    const grantPath = /^\/auth\/agent-grants(?:\/([^/]+)\/(renew|revoke))?$/u.exec(requestUrl.pathname)
    if (!grantPath) return null
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    grantCalls.push({ path: requestUrl.pathname, body })
    const deadline = { idle_expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString(),
      expires_at: new Date(Date.now() + 90 * 86_400_000).toISOString() }
    if (!grantPath[1]) {
      const claims = claimsOf(String(body.subject_token))
      const userId = ids.find(id => subjects.get(id) === claims.sub)
      if (!userId || !allowed.has(userId) || stale(userId, claims.tv)) return answer({}, 403)
      const handle = `grant-${randomUUID()}`
      grants.set(handle, { userId, tokenVersion: Number(claims.tv), revoked: false })
      return answer({ grant_handle: handle, ...deadline })
    }
    const grant = grants.get(decodeURIComponent(grantPath[1]))
    if (grantPath[2] === 'revoke') {
      if (grant) grant.revoked = true
      return answer({})
    }
    if (!grant || grant.revoked || !allowed.has(grant.userId) || stale(grant.userId, grant.tokenVersion)) {
      return answer({}, 403)
    }
    return answer({ org: { org_id: externalOrgId, org_role: roles.get(grant.userId), teams: [externalTeamId],
      team_roles: { [externalTeamId]: 'member' } }, ...deadline })
  }
  const fetchImpl = async (requestUrl: URL, init?: RequestInit) => {
    const granted = grantAnswer(requestUrl, init)
    if (granted) return granted
    const claims = claimsOf(new Headers(init?.headers).get('x-uoa-subject-assertion')!)
    const userId = ids.find(id => subjects.get(id) === claims.sub)
    if (['/org/assurance/validate', '/org/me'].includes(requestUrl.pathname) && stale(userId, claims.tv)) {
      return answer({ code: 'TOKEN_EPOCH_CHANGED' }, 401)
    }
    if (requestUrl.pathname === '/org/assurance/validate') return new Response(JSON.stringify({
      ok: true, active: true, assurance_id: claims.sub, method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString(),
    }), { status: 200 })
    if (requestUrl.pathname === '/org/me') return new Response(JSON.stringify({ org: {
      org_id: externalOrgId, org_role: userId ? roles.get(userId) : 'member',
      teams: userId && allowed.has(userId) ? [externalTeamId] : [], team_roles: { [externalTeamId]: 'member' },
    } }), { status: 200 })
    assert.equal(requestUrl.pathname, `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`)
    const requested = requestUrl.searchParams.get('subject_ids')?.split(',')
    const rows = rosterOverride ?? [...allowed].filter(id => !requested || requested.includes(subjects.get(id)!))
      .map(id => ({ subject: subjects.get(id), status: 'ACTIVE',
        orgRole: roles.get(id), teamRole: 'member', identity: { displayName: `Live ${id}`, email: `${id}@uoa.test` } }))
    return new Response(JSON.stringify({ data: rows, meta: { hasMore: false, total: rows.length } }), { status: 200 })
  }
  const transport = { fetchImpl, resolveHost: async () => ['93.184.216.34'] }
  const assuranceResolver = createUoaAssuranceResolver(prisma, encryption)
  const admission = createUoaHumanAdmission(prisma, { settings: assignmentSettings, assuranceResolver, ...transport })
  const sourceFor = (id: string) => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId, teamId: team.id }, actionContext: { requestId: randomUUID(), uoaIdentity: {
      subject: subjects.get(id)!, organizationId: externalOrgId, teamId: externalTeamId,
      tokenVersion: tokenVersions.get(id)!, assuranceCredentialId: proofs.get(id)!,
    } } })
  const actorFor = async (id: string) => {
    const prepared = await prepareActorHumanAuthority(admission, sourceFor(id), { fresh: true })
    assert.ok(prepared.actorContext)
    return prepared.actorContext
  }
  const people = (actor: Awaited<ReturnType<typeof actorFor>>) => prepareExecutorSharingPeople(actor, async () =>
    [...allowed].map(userId => ({ userId, uoaSub: subjects.get(userId)!, name: `Live ${userId}` })))
  const owner = await actorFor(ownerId)
  const created = await createExecutor(prisma, owner, { label: 'Synthetic private computer',
    scope: { kind: 'private', organizationId },
    privateAssignments: [{ principalKind: 'user', userId: ownerId, role: 'admin' }],
  }, undefined, await people(owner))
  const cleanup = async () => {
    await raw.auditLog.deleteMany({ where: { organizationId } })
    await raw.executor.deleteMany({ where: { organizationId } })
    // Grants the API issued in a test carry this fixture's subjects, not a pre-known id.
    await raw.uoaAssuranceCredential.deleteMany({ where: { OR: [{ id: { in: allProofs } },
      { subject: { in: [...subjects.values()] } }] } })
    await raw.team.deleteMany({ where: { id: team.id } })
    await raw.project.deleteMany({ where: { id: project.id } })
    await raw.organization.deleteMany({ where: { id: organizationId } })
    await raw.user.deleteMany({ where: { id: { in: ids } } })
    await raw.$disconnect()
  }
  return { raw, prisma, organizationId, externalOrgId, externalTeamId, teamId: team.id, projectId: project.id,
    ownerId, adminId, memberId, otherId, allowed, roles, subjects, proofs, owner, actorFor, sourceFor,
    people, executorId: created.executor.id, invitation: created.invitation, transport, assuranceResolver, cleanup,
    admission, allProofs, encryption, tokenVersions, grants, grantCalls,
    /** UOA moves this person to a new token epoch: their older proofs and grants are refused. */
    setEpoch: (userId: string, tokenVersion: number) => { epochs.set(userId, tokenVersion) },
    setRoster: (rows: typeof rosterOverride) => { rosterOverride = rows } }
}

/** A computer grant UOA issued for one person, sealed in custody exactly as the API seals one. */
export const mintPrivateAssignmentGrant = async (
  f: Awaited<ReturnType<typeof privateAssignmentFixture>>, userId: string,
) => {
  const handle = `grant-${randomUUID()}`, id = randomUUID(), requestId = randomUUID()
  const subject = f.subjects.get(userId)!, tokenVersion = f.tokenVersions.get(userId)!
  f.grants.set(handle, { userId, tokenVersion, revoked: false })
  await f.raw.uoaAssuranceCredential.create({ data: { id, kind: 'agent_grant', agentGrantRequestId: requestId,
    assuranceId: `agent_grant:${requestId}`, subject, organizationId: f.externalOrgId, teamId: f.externalTeamId,
    tokenVersion, clientDomain: assignmentSettings.sourceDomain, expiresAt: new Date(Date.now() + 90 * 86_400_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(f.encryption), 'uoa.assurance', handle) } })
  f.allProofs.push(id)
  return { handle, identity: { subject, organizationId: f.externalOrgId, teamId: f.externalTeamId, tokenVersion,
    assuranceCredentialId: id } }
}

/** A second real custody record and fresh signed admission, with no identity/profile mirror. */
export const mintPrivateAssignmentProof = async (
  f: Awaited<ReturnType<typeof privateAssignmentFixture>>, userId: string,
  input: { sameFamily: boolean; subject?: string; tokenVersion?: number },
) => {
  // The previous sign-in may already be pruned, as when a test erases the pairing proof: a new family needs none.
  const previous = await f.raw.uoaAssuranceCredential.findUnique({ where: { id: f.proofs.get(userId)! } })
  if (input.sameFamily && !previous) throw new Error('No previous sign-in to share a family with')
  if (input.subject !== undefined) {
    f.subjects.set(userId, input.subject)
    await f.raw.user.update({ where: { id: userId }, data: { uoaSub: input.subject } })
  }
  if (input.tokenVersion !== undefined) f.tokenVersions.set(userId, input.tokenVersion)
  const id = randomUUID(), subject = f.subjects.get(userId)!
  await f.raw.uoaAssuranceCredential.create({ data: { id, subject, assuranceId: subject,
    organizationId: f.externalOrgId, teamId: f.externalTeamId, tokenVersion: f.tokenVersions.get(userId)!,
    familyId: input.sameFamily && previous ? previous.familyId : randomUUID(),
    connectionId: input.sameFamily && previous ? previous.connectionId : randomUUID(),
    clientDomain: previous?.clientDomain ?? assignmentSettings.sourceDomain,
    expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(f.encryption), 'uoa.assurance', `fixture-${id}`) } })
  f.proofs.set(userId, id)
  f.allProofs.push(id)
  return f.actorFor(userId)
}
