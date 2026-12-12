import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { SECRET_REVEAL_FRESHNESS_SECONDS, SECRET_REVEAL_HIDE_AFTER_SECONDS } from '@nessie/schemas'

import { InfisicalVaultError } from '../src/services/infisical-vault.js'
import { createLocalMemorySecretVault, type SecretVault } from '../src/services/secret-vault.js'
import { json, makeRevealWorld, PASSWORD, revealApp, type RevealWorld } from './support/secret-reveal-world.js'

/**
 * Showing a secret to a person (docs/secret-management-spec.md → "Showing a
 * secret"), against the real tables, on a local install with a memory vault.
 * Every refusal is asserted by its own code, so a guard that stopped refusing
 * turns its assertion red.
 */
const DATABASE = process.env.DATABASE_URL
const prisma = DATABASE ? new PrismaClient() : (null as unknown as PrismaClient)
const opts = { skip: !DATABASE }

type App = ReturnType<typeof revealApp>

/** A live value for `reference`, saved the way `POST /api/v1/workflows/secrets` saves it. */
const save = async (app: App, world: RevealWorld, userId: string, body: Record<string, unknown>) => {
  const response = await app.as(userId).inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: body })
  assert.equal(response.statusCode, 201, response.body)
  return json(response).data as { reference: string } & Record<string, unknown>
}

const verify = (app: App, userId: string, password = PASSWORD, sessionId?: string) => app.as(userId, sessionId
  ? { sessionId } : {}).inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification', payload: { currentPassword: password } })

const reveal = (app: App, userId: string, reference: string, rest: Parameters<App['as']>[1] = {}) =>
  app.as(userId, rest).inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/reveal`, payload: {} })

const fakeValue = () => `obviously-fake-${randomUUID()}`

test('a parent signs in again, sees a login once, and the audit names who, what, when and from where', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const value = fakeValue()
  const login = await save(app, world, world.owner, {
    description: 'Broadband', name: 'LOGIN_BROADBAND_TEST', note: 'Router in the hall', scopeId: world.parentsProjectId,
    scopeType: 'project', userName: 'carter.family', value, webAddress: 'https://broadband.example',
  })
  assert.equal(login.userName, 'carter.family')
  assert.equal(login.webAddress, 'https://broadband.example')
  assert.equal(login.note, 'Router in the hall')
  assert.equal(JSON.stringify(login).includes(value), false)

  const asked = await reveal(app, world.owner, login.reference)
  assert.equal(asked.statusCode, 403, asked.body)
  assert.equal(json(asked).error?.code, 'SECRET_REVEAL_VERIFICATION_REQUIRED')
  assert.equal(json(asked).error?.details?.method, 'password')
  assert.equal(asked.body.includes(value), false)

  const state = await app.as(world.owner).inject({ method: 'GET', url: '/api/v1/workflows/secrets/reveal-verification' })
  assert.equal(state.headers['cache-control'], 'no-store')
  assert.deepEqual(json(state).data, { method: 'password', verifiedUntil: null })

  const wrong = await verify(app, world.owner, 'not the password')
  assert.equal(wrong.statusCode, 403, wrong.body)
  assert.equal(json(wrong).error?.code, 'SECRET_REVEAL_VERIFICATION_FAILED')
  assert.equal((await reveal(app, world.owner, login.reference)).statusCode, 403, 'a wrong password proves nothing')

  const before = Date.now()
  const right = await verify(app, world.owner)
  assert.equal(right.statusCode, 200, right.body)
  const until = Date.parse(String(json(right).data?.verifiedUntil))
  assert.ok(until - before <= SECRET_REVEAL_FRESHNESS_SECONDS * 1_000 + 2_000
    && until - before >= SECRET_REVEAL_FRESHNESS_SECONDS * 1_000 - 2_000, 'the proof lasts five minutes')

  const shown = await app.as(world.owner).inject({ headers: { 'user-agent': 'reveal-test-agent' }, method: 'POST',
    payload: {}, url: `/api/v1/workflows/secrets/${login.reference}/reveal` })
  assert.equal(shown.statusCode, 200, shown.body)
  assert.equal(shown.headers['cache-control'], 'no-store')
  assert.deepEqual(json(shown).data, { hideAfterSeconds: SECRET_REVEAL_HIDE_AFTER_SECONDS, value })

  const secret = await prisma.secret.findUniqueOrThrow({ where: { reference: login.reference } })
  const audit = await prisma.auditLog.findMany({ where: { organizationId: world.organizationId, action: 'secret.revealed' } })
  assert.equal(audit.length, 1)
  assert.equal(audit[0]!.actorId, world.owner)
  assert.equal(audit[0]!.resourceId, secret.id)
  assert.equal(audit[0]!.userAgent, 'reveal-test-agent')
  assert.ok(audit[0]!.ipAddress, 'where it was shown from')
  assert.ok(audit[0]!.createdAt.getTime() >= before)
  const everything = await prisma.auditLog.findMany({ where: { organizationId: world.organizationId } })
  assert.equal(JSON.stringify(everything).includes(value), false, 'no audit row holds the value')
  assert.equal(JSON.stringify(everything).includes(PASSWORD), false, 'nor the password')
  assert.ok(everything.some((row) => row.action === 'secret.reveal_verified'))
  await app.app.close()
})

test('a grown-up let in to a protected project saves, sees, edits and changes its logins', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const value = fakeValue()
  const login = await save(app, world, world.grownUp, {
    description: 'School', name: 'LOGIN_SCHOOL_TEST', scopeId: world.parentsProjectId, scopeType: 'project', value,
  })
  assert.equal((await verify(app, world.grownUp)).statusCode, 200)
  assert.equal(json(await reveal(app, world.grownUp, login.reference)).data?.value, value)

  const edited = await app.as(world.grownUp).inject({ method: 'PATCH', url: `/api/v1/workflows/secrets/${login.reference}`,
    payload: { userName: 'mum@school', webAddress: 'https://school.example/login' } })
  assert.equal(edited.statusCode, 200, edited.body)
  assert.equal(json(edited).data?.userName, 'mum@school')
  const changed = fakeValue()
  const rotated = await app.as(world.grownUp).inject({ method: 'POST', url: `/api/v1/workflows/secrets/${login.reference}/rotate`,
    payload: { value: changed } })
  assert.equal(rotated.statusCode, 200, rotated.body)
  assert.equal(json(await reveal(app, world.grownUp, login.reference)).data?.value, changed)

  const listed = await app.as(world.grownUp).inject({ method: 'GET', url: '/api/v1/workflows/secrets' })
  const row = (json(listed).data as unknown as { reference: string; viewerMayManage: boolean }[])
    .find((secret) => secret.reference === login.reference)
  assert.equal(row?.viewerMayManage, true)

  // Taken off the project, they lose it: not listed, not shown, not edited.
  await prisma.projectMember.deleteMany({ where: { projectId: world.parentsProjectId, userId: world.grownUp } })
  const after = await reveal(app, world.grownUp, login.reference)
  assert.equal(after.statusCode, 403, after.body)
  assert.equal(json(after).error?.code, 'SECRET_REVEAL_DENIED')
  await app.app.close()
})

test('an ordinary member who may not manage a secret is refused it, whatever their proof', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const login = await save(app, world, world.owner, {
    name: 'LOGIN_BANK_TEST', scopeId: world.parentsProjectId, scopeType: 'project', value: fakeValue(),
  })
  assert.equal((await verify(app, world.member)).statusCode, 200)
  const refused = await reveal(app, world.member, login.reference)
  assert.equal(refused.statusCode, 403, refused.body)
  assert.equal(json(refused).error?.code, 'SECRET_REVEAL_DENIED')
  const edit = await app.as(world.member).inject({ method: 'PATCH', url: `/api/v1/workflows/secrets/${login.reference}`,
    payload: { note: 'mine now' } })
  assert.equal(edit.statusCode, 403, edit.body)
  await app.app.close()
})

test('a locked secret above the person\'s reach is listed, greyed, and never shown to them', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const team = await save(app, world, world.owner, {
    locked: true, name: 'SHARED_API_KEY', scopeId: world.teamA, scopeType: 'team', value: fakeValue(),
  })
  const listed = await app.as(world.member).inject({ method: 'GET', url: '/api/v1/workflows/secrets' })
  const row = (json(listed).data as unknown as { reference: string; viewerMayManage: boolean }[])
    .find((secret) => secret.reference === team.reference)
  assert.equal(row?.viewerMayManage, false, 'a member sees the team\'s locked key but may not manage it')
  assert.equal((await verify(app, world.member)).statusCode, 200)
  const refused = await reveal(app, world.member, team.reference)
  assert.equal(refused.statusCode, 403, refused.body)
  assert.equal(json(refused).error?.code, 'SECRET_REVEAL_DENIED')
  // The team's admin, who may manage it, sees it.
  assert.equal((await verify(app, world.owner)).statusCode, 200)
  assert.equal((await reveal(app, world.owner, team.reference)).statusCode, 200)
  await app.app.close()
})

test('another team\'s secret is not found, for an organisation owner too', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const created = await app.as(world.owner, { teamId: world.teamB }).inject({ method: 'POST', url: '/api/v1/workflows/secrets',
    payload: { name: 'B_ONLY', scopeId: world.otherTeamProjectId, scopeType: 'project', value: fakeValue() } })
  assert.equal(created.statusCode, 201, created.body)
  const reference = String(json(created).data?.reference)
  const teamKey = await app.as(world.owner, { teamId: world.teamB }).inject({ method: 'POST', url: '/api/v1/workflows/secrets',
    payload: { name: 'B_TEAM', scopeId: world.teamB, scopeType: 'team', value: fakeValue() } })
  assert.equal(teamKey.statusCode, 201, teamKey.body)
  assert.equal((await verify(app, world.owner)).statusCode, 200)
  for (const ref of [reference, String(json(teamKey).data?.reference)]) {
    const refused = await reveal(app, world.owner, ref)
    assert.equal(refused.statusCode, 404, refused.body)
    assert.equal(json(refused).error?.code, 'SECRET_NOT_FOUND')
  }
  await app.app.close()
})

test('a supervised member is refused the proof and the reveal on the server, even of their own secret', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const guarded = revealApp(prisma, world)
  const own = await save(guarded, world, world.child, { name: 'CHILD_GAME_KEY', scopeType: 'personal', value: fakeValue() })
  for (const [method, url, payload] of [
    ['POST', '/api/v1/workflows/secrets/reveal-verification', { currentPassword: PASSWORD }],
    ['POST', '/api/v1/workflows/secrets/reveal-verification/challenge', {}],
    ['POST', `/api/v1/workflows/secrets/${own.reference}/reveal`, {}],
  ] as const) {
    const refused = await guarded.as(world.child).inject({ method, url, payload })
    assert.equal(refused.statusCode, 403, `${url}: ${refused.body}`)
    assert.equal(json(refused).error?.code, 'SUPERVISED_MEMBER')
  }
  // The refusal is the supervision rule's, not some other check's: without it the same requests pass.
  const unguarded = revealApp(prisma, world, { supervisedHook: false, vault: guarded.vault })
  assert.equal((await verify(unguarded, world.child)).statusCode, 200)
  assert.equal((await reveal(unguarded, world.child, own.reference)).statusCode, 200)
  await guarded.app.close()
  await unguarded.app.close()
})

test('only a person\'s own interactive session is admitted', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const own = await save(app, world, world.owner, { name: 'OWNER_KEY', scopeType: 'personal', value: fakeValue() })
  assert.equal((await verify(app, world.owner)).statusCode, 200)
  const refusedWith = async (rest: Parameters<App['as']>[1], what: string) => {
    const response = await reveal(app, world.owner, own.reference, rest)
    assert.equal(response.statusCode, 403, `${what}: ${response.body}`)
    assert.equal(json(response).error?.code, 'SECRET_REVEAL_PERSON_ONLY', what)
    const proof = await app.as(world.owner, rest).inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification',
      payload: { currentPassword: PASSWORD } })
    assert.equal(json(proof).error?.code, 'SECRET_REVEAL_PERSON_ONLY', `${what} cannot prove presence either`)
  }
  await refusedWith({ authenticatedWith: undefined }, 'a request not on a session (API key, machine credential)')
  await refusedWith({ mutate: (actor) => ({ ...actor, actionContext: { ...actor.actionContext, agentCredentialId: 'cred' } }) },
    'a paired agent or MCP client')
  await refusedWith({ mutate: (actor) => ({ ...actor, actionContext: { ...actor.actionContext,
    siteAgentHost: { authorizationId: randomUUID(), externalSubjectRef: 'x'.repeat(20), revision: 1 } } }) },
  'a site-agent host handoff')
  await refusedWith({ mutate: (actor) => ({ ...actor, actionContext: { ...actor.actionContext, agentId: randomUUID() } }) },
    'an agent acting')
  await refusedWith({ mutate: (actor) => ({ ...actor, actionContext: { ...actor.actionContext,
    machinePurpose: 'agent.reminder' } }) }, 'machine work')
  await refusedWith({ mutate: (actor) => ({ ...actor, actionContext: { ...actor.actionContext, effectiveUserId: world.member } }) },
    'a delegated identity')
  await refusedWith({ mutate: (actor) => ({ ...actor, actor: { ...actor.actor, actorType: 'agent' } }) }, 'an agent actor')
  await refusedWith({ mutate: (actor) => ({ ...actor, actionContext: { ...actor.actionContext, sessionId: undefined } }) },
    'no session')
  // The same person in their own session is shown it.
  assert.equal((await reveal(app, world.owner, own.reference)).statusCode, 200)
  await app.app.close()
})

test('a proof is this session\'s, for five minutes, and a revoked secret is not shown', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const own = await save(app, world, world.owner, { name: 'OWNER_SESSION_KEY', scopeType: 'personal', value: fakeValue() })
  assert.equal((await verify(app, world.owner, PASSWORD, 'session-one')).statusCode, 200)
  assert.equal((await reveal(app, world.owner, own.reference, { sessionId: 'session-one' })).statusCode, 200)
  const other = await reveal(app, world.owner, own.reference, { sessionId: 'session-two' })
  assert.equal(json(other).error?.code, 'SECRET_REVEAL_VERIFICATION_REQUIRED', 'another session has not proved anything')
  const otherTeam = await reveal(app, world.owner, own.reference, { sessionId: 'session-one', teamId: world.teamB })
  assert.equal(json(otherTeam).error?.code, 'SECRET_REVEAL_VERIFICATION_REQUIRED', 'nor has the same session in another team')

  await prisma.secretRevealVerification.updateMany({ where: { sessionId: 'session-one', userId: world.owner },
    data: { expiresAt: new Date(Date.now() - 1_000) } })
  const lapsed = await reveal(app, world.owner, own.reference, { sessionId: 'session-one' })
  assert.equal(json(lapsed).error?.code, 'SECRET_REVEAL_VERIFICATION_REQUIRED', 'a proof older than five minutes is not fresh')

  assert.equal((await verify(app, world.owner, PASSWORD, 'session-one')).statusCode, 200)
  await app.as(world.owner, { sessionId: 'session-one' }).inject({ method: 'POST',
    url: `/api/v1/workflows/secrets/${own.reference}/revoke`, payload: {} })
  const revoked = await reveal(app, world.owner, own.reference, { sessionId: 'session-one' })
  assert.equal(revoked.statusCode, 409, revoked.body)
  assert.equal(json(revoked).error?.code, 'SECRET_NOT_ACTIVE')
  await app.app.close()
})

test('the per-person limit answers with its own code, apart from "not allowed"', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world, { revealsPerWindow: 2 })
  const own = await save(app, world, world.owner, { name: 'OWNER_LIMIT_KEY', scopeType: 'personal', value: fakeValue() })
  assert.equal((await verify(app, world.owner)).statusCode, 200)
  assert.equal((await reveal(app, world.owner, own.reference)).statusCode, 200)
  assert.equal((await reveal(app, world.owner, own.reference)).statusCode, 200)
  const limited = await reveal(app, world.owner, own.reference)
  assert.equal(limited.statusCode, 429, limited.body)
  assert.equal(json(limited).error?.code, 'SECRET_REVEAL_RATE_LIMITED')
  assert.ok(Number(limited.headers['retry-after']) > 0)
  // Another person's allowance is their own.
  const grownUpLogin = await save(app, world, world.grownUp, { name: 'GROWN_UP_KEY', scopeType: 'personal', value: fakeValue() })
  assert.equal((await verify(app, world.grownUp)).statusCode, 200)
  assert.equal((await reveal(app, world.grownUp, grownUpLogin.reference)).statusCode, 200)
  await app.app.close()
})

test('an account with no way to sign in again here is refused, never let through', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const own = await save(app, world, world.passwordless, { name: 'NO_PASSWORD_KEY', scopeType: 'personal', value: fakeValue() })
  const state = await app.as(world.passwordless).inject({ method: 'GET', url: '/api/v1/workflows/secrets/reveal-verification' })
  assert.deepEqual(json(state).data, { method: 'unavailable', verifiedUntil: null })
  const proof = await verify(app, world.passwordless, 'anything')
  assert.equal(proof.statusCode, 409, proof.body)
  assert.equal(json(proof).error?.code, 'SECRET_REVEAL_VERIFICATION_UNAVAILABLE')
  const code = await app.as(world.passwordless).inject({ method: 'POST', url: '/api/v1/workflows/secrets/reveal-verification/challenge',
    payload: {} })
  assert.equal(json(code).error?.code, 'SECRET_REVEAL_VERIFICATION_UNAVAILABLE', 'a local install sends no codes')
  const refused = await reveal(app, world.passwordless, own.reference)
  assert.equal(json(refused).error?.code, 'SECRET_REVEAL_VERIFICATION_REQUIRED')
  assert.equal(json(refused).error?.details?.method, 'unavailable')
  await app.app.close()
})

/** The five things managing a project secret means, each answered with its status and code. */
const fiveActs = async (app: App, userId: string, projectId: string, reference: string) => {
  const as = () => app.as(userId)
  const create = await as().inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
    name: `ACT_${randomUUID().slice(0, 8).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`, scopeId: projectId,
    scopeType: 'project', value: fakeValue() } })
  const shown = await reveal(app, userId, reference)
  const edit = await as().inject({ method: 'PATCH', url: `/api/v1/workflows/secrets/${reference}`, payload: { note: 'checked' } })
  const rotate = await as().inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/rotate`, payload: { value: fakeValue() } })
  const revoke = await as().inject({ method: 'POST', url: `/api/v1/workflows/secrets/${reference}/revoke`, payload: {} })
  const code = (response: { body: string; statusCode: number }) =>
    `${response.statusCode} ${json(response).error?.code ?? ''}`.trim()
  return { create: code(create), edit: code(edit), reveal: code(shown), revoke: code(revoke), rotate: code(rotate) }
}

const projectSecret = async (app: App, world: RevealWorld, projectId: string, name: string) =>
  (await save(app, world, world.owner, { name, scopeId: projectId, scopeType: 'project', value: fakeValue() })).reference

test('a protected project\'s members manage its secrets; a public project\'s members do not', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  for (const userId of [world.grownUp, world.member, world.owner]) assert.equal((await verify(app, userId)).statusCode, 200)

  // The same grown-up belongs to both projects: standing follows the project's visibility, not the person.
  assert.deepEqual(await fiveActs(app, world.grownUp, world.parentsProjectId,
    await projectSecret(app, world, world.parentsProjectId, 'PROTECTED_KEY')),
  { create: '201', edit: '200', reveal: '200', revoke: '200', rotate: '200' }, 'a protected project\'s member does all five')
  const refused = { create: '403 SECRET_SCOPE_DENIED', edit: '403 SECRET_MANAGE_DENIED', reveal: '403 SECRET_REVEAL_DENIED',
    revoke: '403 SECRET_MANAGE_DENIED', rotate: '403 SECRET_MANAGE_DENIED' }
  assert.deepEqual(await fiveActs(app, world.grownUp, world.publicProjectId,
    await projectSecret(app, world, world.publicProjectId, 'PUBLIC_KEY_A')), refused, 'the same person, a public project')
  assert.deepEqual(await fiveActs(app, world.member, world.publicProjectId,
    await projectSecret(app, world, world.publicProjectId, 'PUBLIC_KEY_B')), refused, 'a public project\'s member')
  assert.deepEqual(await fiveActs(app, world.member, world.parentsProjectId,
    await projectSecret(app, world, world.parentsProjectId, 'PROTECTED_KEY_B')), refused, 'a protected project\'s non-member')
  assert.deepEqual(await fiveActs(app, world.owner, world.publicProjectId,
    await projectSecret(app, world, world.publicProjectId, 'PUBLIC_KEY_C')),
  { create: '201', edit: '200', reveal: '200', revoke: '200', rotate: '200' }, 'an owner outside both projects')

  // An explicit manage grant still works on a public project's secret.
  const granted = await projectSecret(app, world, world.publicProjectId, 'PUBLIC_GRANTED_KEY')
  const row = await prisma.secret.findUniqueOrThrow({ where: { reference: granted } })
  await prisma.secretGrant.create({ data: { createdById: world.owner, permissions: ['manage'], principalId: world.member,
    principalType: 'user', secretId: row.id } })
  assert.equal((await reveal(app, world.member, granted)).statusCode, 200, 'a manage grant')
  await app.app.close()
})

test('a supervised member of a public project is refused as before', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const reference = await projectSecret(app, world, world.publicProjectId, 'CHILD_PUBLIC_KEY')
  const shown = await reveal(app, world.child, reference)
  assert.equal(json(shown).error?.code, 'SUPERVISED_MEMBER')
  const created = await app.as(world.child).inject({ method: 'POST', url: '/api/v1/workflows/secrets', payload: {
    name: 'CHILD_WRITES', scopeId: world.publicProjectId, scopeType: 'project', value: fakeValue() } })
  assert.equal(json(created).error?.code, 'SECRET_SCOPE_DENIED')
  await app.app.close()
})

test('a protected project made public takes its members\' standing at once, and gives it back', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const app = revealApp(prisma, world)
  const reference = await projectSecret(app, world, world.parentsProjectId, 'FLIP_KEY')
  assert.equal((await verify(app, world.grownUp)).statusCode, 200)
  const standing = async () => {
    const listed = await app.as(world.grownUp).inject({ method: 'GET', url: '/api/v1/workflows/secrets' })
    const row = (json(listed).data as unknown as { reference: string; viewerMayManage: boolean }[])
      .find((secret) => secret.reference === reference)
    const shown = await reveal(app, world.grownUp, reference)
    const edit = await app.as(world.grownUp).inject({ method: 'PATCH', url: `/api/v1/workflows/secrets/${reference}`,
      payload: { note: `n-${randomUUID()}` } })
    return { edit: edit.statusCode, listed: row?.viewerMayManage, reveal: shown.statusCode }
  }
  assert.deepEqual(await standing(), { edit: 200, listed: true, reveal: 200 })
  await prisma.project.update({ where: { id: world.parentsProjectId }, data: { visibility: 'public' } })
  assert.deepEqual(await standing(), { edit: 403, listed: false, reveal: 403 }, 'decided at the request, nothing stored')
  await prisma.project.update({ where: { id: world.parentsProjectId }, data: { visibility: 'protected' } })
  assert.deepEqual(await standing(), { edit: 200, listed: true, reveal: 200 })
  await app.app.close()
})

test('a vault failure reaches the person as a fixed sentence, never the vault\'s own words', opts, async () => {
  const world = await makeRevealWorld(prisma)
  const memory = createLocalMemorySecretVault()
  const leaky = `obviously-fake-${randomUUID()} /nessie/${world.organizationId}/project/x token-abc123`
  let failWith: InfisicalVaultError | null = null
  const vault: SecretVault = { ...memory, revealValue: async (input) => {
    if (failWith) throw failWith
    return memory.revealValue(input)
  } }
  const app = revealApp(prisma, world, { vault })
  const reference = await projectSecret(app, world, world.parentsProjectId, 'VAULT_ERROR_KEY')
  assert.equal((await verify(app, world.owner)).statusCode, 200)
  for (const [code, status, apiCode, sentence] of [
    ['UNAVAILABLE', 502, 'VAULT_UNAVAILABLE', 'The vault could not complete this operation.'],
    ['NOT_CONFIGURED', 503, 'SECRETS_NOT_CONFIGURED', 'Secrets are not configured for this deployment.'],
  ] as const) {
    failWith = new InfisicalVaultError(leaky, code)
    const response = await reveal(app, world.owner, reference)
    assert.equal(response.statusCode, status, response.body)
    assert.equal(json(response).error?.code, apiCode)
    assert.equal((JSON.parse(response.body) as { error: { message: string } }).error.message, sentence)
    assert.equal(response.body.includes('obviously-fake'), false)
    assert.equal(response.body.includes('/nessie/'), false)
    assert.equal(response.body.includes('token-abc123'), false)
  }
  await app.app.close()
})
