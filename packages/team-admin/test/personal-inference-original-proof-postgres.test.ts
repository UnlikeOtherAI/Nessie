import assert from 'node:assert/strict'
import { generateKeyPairSync, createHash, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { prepareLocalInferenceSelectionAuthority, consumeLocalInferenceSelectionAuthority,
  prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority } from '../src/personal-inference-binding-authority.js'
import { preparePersonalInferenceRunAuthority, consumePersonalInferenceRunAuthority }
  from '../src/personal-inference-run-authority.js'
import { preparePersonalInferenceHostPrincipal, consumePersonalInferenceHostPrincipal } from '../src/personal-inference-host-authority.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'personal-source-isolated-test-encryption'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
  kid: 'personal-test', clientSecret: 'test-only', privateKeyPem }
const key = () => {
  const bytes = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' })
  return { publicKey: bytes.toString('base64url'), fingerprint: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }
}
async function fixture(t: TestContext) {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Product data' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const config = loadConfig({ argv: [], env: {} })
  const deployment = { ...config, mode: 'selfHosted' as const, api: { ...config.api, publicUrl: 'https://nessie.test' } }
  const proofIds: string[] = [], people: string[] = []
  t.after(async () => {
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: org.id } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: org.id } })
    await prisma.executorPersonalInferenceDelegation.deleteMany({ where: { organizationId: org.id } })
    await prisma.executor.deleteMany({ where: { organizationId: org.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: { in: proofIds } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [user.id, ...people] } } })
    await prisma.$disconnect()
  })
  const identity = async () => {
    const id = randomUUID(); proofIds.push(id)
    const source = { subject: user.uoaSub!, organizationId: org.externalOrgId!, teamId: team.externalTeamId!,
      tokenVersion: 3, assuranceCredentialId: id }
    await prisma.uoaAssuranceCredential.create({ data: { id, assuranceId: `upstream-${id}`, subject: source.subject,
      organizationId: source.organizationId, teamId: source.teamId, tokenVersion: source.tokenVersion,
      clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `original-${id}`) } })
    return source
  }
  const hostProof = await identity(), editorProof = await identity()
  const machine = key(), companion = key()
  const executor = await prisma.executor.create({ data: { organizationId: org.id, scopeKind: 'private',
    pairingOwnerUserId: user.id, pairingTeamId: team.id, pairingUoaIdentity: hostProof,
    label: 'Original paired source', status: 'online', activeConnectionEpoch: 1n,
    machinePublicKey: machine.publicKey, machineKeyFingerprint: machine.fingerprint } })
  const delegation = await prisma.executorPersonalInferenceDelegation.create({ data: { executorId: executor.id,
    profileId: randomUUID(), organizationId: org.id, teamId: team.id, ownerUserId: user.id,
    ownerSubject: user.uoaSub!, identityIssuer: 'https://authentication.unlikeotherai.com', serverOrigin: 'https://nessie.test',
    publicKey: companion.publicKey, publicKeyFingerprint: companion.fingerprint, parentConnectionEpoch: 1n,
    uoaIdentity: hostProof, expiresAt: new Date(Date.now() + 600_000) } })
  const host = await prisma.localInferenceHost.create({ data: { organizationId: org.id, custodianUserId: user.id,
    executorId: executor.id, transport: 'executor', role: 'chatgpt', personalDelegationId: delegation.id,
    personalTeamId: team.id, personalProfileId: delegation.profileId, publicKey: companion.publicKey,
    publicKeyFingerprint: companion.fingerprint, displayLabel: 'Personal source' } })
  const agent = await prisma.agent.create({ data: { organizationId: org.id, ownerUserId: user.id,
    teamId: team.id, visibility: 'private', name: 'Private binding source test agent' } })
  let inside = false, outage = false, requests = 0
  const references = new Set<string>(), denied = new Set<string>()
  const admission = () => createUoaHumanAdmission(prisma, { settings, resolveHost: async () => ['93.184.216.34'],
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), fetchImpl: async (url: URL,
      init?: RequestInit) => {
      assert.equal(inside, false, 'No upstream HTTP may run inside protected transactions')
      requests += 1
      if (outage) return new Response('{}', { status: 503 })
      if (url.pathname === '/org/assurance/validate') {
        const body = JSON.parse(String(init?.body)) as { assurance_ref: string }
        references.add(body.assurance_ref)
        if (denied.has(body.assurance_ref)) return new Response(JSON.stringify({ ok: false }), { status: 200 })
        return new Response(JSON.stringify({ ok: true, active: true, assurance_id: 'upstream-proof', method: 'sso',
          policy_generation: 1, expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60000).toISOString() }), { status: 200 })
      }
      return new Response(JSON.stringify({ org: { org_id: org.externalOrgId, org_role: 'member', teams: [team.externalTeamId],
        team_roles: { [team.externalTeamId!]: 'member' } } }), { status: 200 })
    } })
  const humanAuthority = admission()
  const input = { organizationId: org.id, teamId: team.id, editorUserId: user.id, editorUoaIdentity: editorProof,
    hostId: host.id, config: deployment, modelName: 'chatgpt-test', manifestDigest: 'a'.repeat(64) }
  const hostInput = { organizationId: org.id, teamId: team.id, ownerUserId: user.id, hostId: host.id,
    config: deployment }
  const transaction = async <T>(action: (tx: Prisma.TransactionClient) => Promise<T>) => {
    inside = true
    try { return await prisma.$transaction(action) } finally { inside = false }
  }

  /** A sign-in that is still open: a live session family whose current proof is this custody row. */
  const openSignIn = async (owner: { id: string; uoaSub: string | null } = user, teamId = team.externalTeamId!) => {
    const id = randomUUID(), familyId = randomUUID(), tokenId = randomUUID(), sessionId = randomUUID()
    proofIds.push(id)
    const expiresAt = new Date(Date.now() + 600_000)
    const source = { subject: owner.uoaSub!, organizationId: org.externalOrgId!, teamId, tokenVersion: 3,
      assuranceCredentialId: id }
    await prisma.uoaAssuranceCredential.create({ data: { id, familyId, assuranceId: `upstream-${id}`,
      subject: source.subject, organizationId: source.organizationId, teamId, tokenVersion: 3,
      clientDomain: settings.sourceDomain, expiresAt,
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', `original-${id}`) } })
    await prisma.refreshToken.create({ data: { id: tokenId, userId: owner.id, familyId, sessionId,
      providerId: 'uoa', providerType: 'oidc', tokenHash: `local-${tokenId}`, expiresAt } })
    await prisma.uoaSessionCredential.create({ data: { familyId, userId: owner.id, providerId: 'uoa',
      subject: source.subject, organizationId: source.organizationId, teamId, tokenVersion: 3,
      assuranceCredentialId: id, configUrl: settings.configUrl, refreshTokenHash: `upstream-${tokenId}`,
      refreshTokenCiphertext: 'sealed', refreshTokenIv: 'iv', refreshTokenAuthTag: 'tag',
      refreshTokenExpiresAt: expiresAt, lastLocalTokenId: tokenId } })
    return { ...source, familyId, sessionId }
  }

  const person = async () => {
    const created = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
    people.push(created.id)
    return created
  }

  return { prisma, org, user, team, agent, host, executor, hostProof, editorProof, input, hostInput, humanAuthority,
    admission, identity, openSignIn, person, references, denied, transaction, requests: () => requests,
    outage: () => { outage = true }, recover: () => { outage = false } }
}

/** An active choice of a model on the owner's own computer, as Strata on Maxis or Ollama on Minis. */
async function standingChoice(f: Awaited<ReturnType<typeof fixture>>, saved?: { assuranceCredentialId: string }) {
  const host = await f.prisma.localInferenceHost.create({ data: { organizationId: f.org.id,
    custodianUserId: f.user.id, transport: 'executor', executorId: f.executor.id, displayLabel: 'Owner computer' } })
  const agent = await f.prisma.agent.create({ data: { organizationId: f.org.id, ownerUserId: f.user.id,
    teamId: f.team.id, visibility: 'team', name: 'Standing local choice test agent' } })
  const row = await f.prisma.agentLocalInferenceBinding.create({ data: { organizationId: f.org.id,
    agentId: agent.id, hostId: host.id, modelName: 'strata', manifestDigest: 'b'.repeat(64),
    capabilitySnapshot: {}, numCtx: 8192, agentEditRevision: agent.updatedAt, policyVersion: 0,
    preparedEditorUserId: f.user.id, preparedEditorTokenVersion: f.user.tokenVersion,
    preparedEditorUoaSubject: f.user.uoaSub, preparedEditorUoaTokenVersion: 3, status: 'active',
    ...(saved ? { preparedEditorUoaIdentity: saved } : {}) } })
  return { bindingId: row.id, organizationId: f.org.id, editorUserId: f.user.id, teamId: f.team.id,
    config: f.input.config, status: 'active' as const }
}

databaseTest('editor and host consume distinct original encrypted proofs with no transaction HTTP or identity mirrors', async t => {
  const f = await fixture(t)
  const prepared = await prepareLocalInferenceSelectionAuthority(f.prisma, f.input,
    { humanAuthority: f.humanAuthority })
  assert.deepEqual(f.references, new Set([`original-${f.editorProof.assuranceCredentialId}`, `original-${f.hostProof.assuranceCredentialId}`]))
  const requests = f.requests()
  const admitted = await f.transaction(tx => consumeLocalInferenceSelectionAuthority(tx, f.input, prepared))
  assert.equal(admitted.principal?.ownerSubject, f.user.uoaSub)
  assert.equal(f.requests(), requests)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: f.editorProof.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.transaction(tx => consumeLocalInferenceSelectionAuthority(tx, f.input, prepared)),
    /EDITOR_PROOF_REQUIRED/u)
  const hostOnly = await preparePersonalInferenceHostPrincipal(f.prisma, f.hostInput,
    { humanAuthority: f.humanAuthority })
  assert.equal((await f.transaction(tx => consumePersonalInferenceHostPrincipal(tx, f.hostInput,
    hostOnly))).ownerUserId, f.user.id)
})

databaseTest('bound legacy editor null cannot borrow a valid host or be reconstructed by update', async t => {
  const f = await fixture(t)
  const row = await f.prisma.agentLocalInferenceBinding.create({ data: { organizationId: f.org.id,
    agentId: f.agent.id, hostId: f.host.id, modelName: f.input.modelName, manifestDigest: f.input.manifestDigest,
    capabilitySnapshot: {}, numCtx: 8192, agentEditRevision: f.agent.updatedAt, policyVersion: 0,
    preparedEditorUserId: f.user.id, preparedEditorTokenVersion: f.user.tokenVersion,
    preparedEditorUoaSubject: f.user.uoaSub, preparedEditorUoaTokenVersion: 3 } })
  const input = { bindingId: row.id, organizationId: f.org.id, editorUserId: f.user.id, teamId: f.team.id,
    config: f.input.config }
  await assert.rejects(prepareLocalInferenceBindingActivation(f.prisma, input,
    { humanAuthority: f.humanAuthority }), /EDITOR_PROOF_REQUIRED/u)
  await assert.rejects(f.prisma.agentLocalInferenceBinding.update({ where: { id: row.id },
    data: { preparedEditorUoaIdentity: f.editorProof } }), /immutable/u)
  const explicit = await f.prisma.agentLocalInferenceBinding.create({ data: { ...row, id: randomUUID(),
    preparedEditorUoaIdentity: f.editorProof } })
  const prepared = await prepareLocalInferenceBindingActivation(f.prisma, { ...input, bindingId: explicit.id },
    { humanAuthority: f.humanAuthority })
  assert.ok(await f.transaction(tx => consumeLocalInferenceBindingAuthority(tx, { ...input, bindingId: explicit.id, status: 'pending' }, prepared)))
  await f.prisma.user.update({ where: { id: f.user.id }, data: { tokenVersion: { increment: 1 } } })
  await assert.rejects(prepareLocalInferenceBindingActivation(f.prisma, { ...input, bindingId: explicit.id },
    { humanAuthority: f.humanAuthority }), /EDITOR_PROOF_REQUIRED/u)

})

databaseTest('a saved choice outlives the sign-in that saved it and a sign-out everywhere', async t => {
  const f = await fixture(t)
  const saved = { ...f.editorProof }
  const input = await standingChoice(f, saved)
  // The saving sign-in has ended: no live session holds it, and UOA now refuses it.
  f.denied.add(`original-${saved.assuranceCredentialId}`)
  const current = await f.openSignIn()
  const prepared = await prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority })
  assert.ok(f.references.has(`original-${current.assuranceCredentialId}`))
  assert.equal(f.references.has(`original-${saved.assuranceCredentialId}`), false, 'a closed sign-in is not asked')
  const requests = f.requests()
  const admitted = await f.transaction(tx => consumeLocalInferenceBindingAuthority(tx, input, prepared))
  assert.equal(admitted.entitlements.kind, 'uoa')
  assert.equal(f.requests(), requests)
  await f.prisma.user.update({ where: { id: f.user.id }, data: { tokenVersion: { increment: 1 } } })
  const again = await prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority })
  assert.ok(await f.transaction(tx => consumeLocalInferenceBindingAuthority(tx, input, again)))
  // Revoking the chosen proof between preparation and use is still caught under the lock.
  await f.prisma.uoaAssuranceCredential.update({ where: { id: current.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.transaction(tx => consumeLocalInferenceBindingAuthority(tx, input, again)),
    /LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED/u)
})

databaseTest('a legacy choice saved before proofs were captured is admitted from its owner’s open sign-in', async t => {
  const f = await fixture(t)
  const input = await standingChoice(f)
  await assert.rejects(prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority }),
    /LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED/u)
  await f.openSignIn()
  const prepared = await prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority })
  assert.ok(await f.transaction(tx => consumeLocalInferenceBindingAuthority(tx, input, prepared)))
})

databaseTest('only the owner’s own open sign-in in the agent’s team speaks for a saved choice', async t => {
  const f = await fixture(t)
  const input = await standingChoice(f)
  await f.openSignIn(await f.person())
  await f.openSignIn(f.user, randomUUID())
  const refused = await f.openSignIn()
  f.denied.add(`original-${refused.assuranceCredentialId}`)
  await assert.rejects(prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority }),
    /LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED/u)
  f.outage()
  await assert.rejects(prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.admission() }),
    /AUTHORITY_UNAVAILABLE/u)
  f.recover()
  await f.openSignIn()
  assert.ok(await prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority }))
})

databaseTest('a revoked or deleted session never speaks for a saved choice, even with an unrevoked proof', async t => {
  const f = await fixture(t)
  const input = await standingChoice(f)
  const prepare = () => prepareLocalInferenceBindingActivation(f.prisma, input, { humanAuthority: f.humanAuthority })
  // Revocation revokes the family's tokens and can leave its credential row and older proofs behind.
  const revoked = await f.openSignIn()
  await f.prisma.refreshToken.updateMany({ where: { familyId: revoked.familyId }, data: { revokedAt: new Date() } })
  await assert.rejects(prepare(), /LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED/u)
  // Deleting a session revokes its `AuthSession`; the family rows can remain.
  const deleted = await f.openSignIn()
  await f.prisma.authSession.create({ data: { id: deleted.sessionId, userId: f.user.id, revokedAt: new Date() } })
  await assert.rejects(prepare(), /LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED/u)
  assert.equal(f.references.has(`original-${revoked.assuranceCredentialId}`), false)
  assert.equal(f.references.has(`original-${deleted.assuranceCredentialId}`), false)
  await f.openSignIn()
  assert.ok(await prepare())
})

databaseTest('bound authority refuses missing factory, mixed proof, upstream outage, key and epoch replacement', async t => {
  const f = await fixture(t)
  await assert.rejects(prepareLocalInferenceSelectionAuthority(f.prisma, f.input), /AUTHORITY_UNAVAILABLE/u)
  await assert.rejects(prepareLocalInferenceSelectionAuthority(f.prisma, { ...f.input,
    editorUoaIdentity: { ...f.editorProof, teamId: randomUUID() } }, { humanAuthority: f.humanAuthority }),
      /EDITOR_PROOF_REQUIRED/u)
  f.outage()
  await assert.rejects(preparePersonalInferenceHostPrincipal(f.prisma, f.hostInput,
    { humanAuthority: f.admission() }), /AUTHORITY_UNAVAILABLE/u)
  const prepared = await preparePersonalInferenceHostPrincipal(f.prisma, f.hostInput,
    { humanAuthority: f.humanAuthority })
    .catch(() => null)
  // The earlier cached proof was never prepared by this factory; an outage supplies no grant.
  assert.equal(prepared, null)
})

databaseTest('same-person host epoch and companion key replacement cannot reuse an outside prepared receipt', async t => {
  const f = await fixture(t)
  const prepared = await preparePersonalInferenceHostPrincipal(f.prisma, f.hostInput,
    { humanAuthority: f.humanAuthority })
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { activeConnectionEpoch: 2n } })
  await assert.rejects(f.transaction(tx => consumePersonalInferenceHostPrincipal(tx, f.hostInput, prepared)),
    /CONNECTION_UNAVAILABLE/u)
  await f.prisma.executor.update({ where: { id: f.executor.id }, data: { activeConnectionEpoch: 1n } })
  await f.prisma.localInferenceHost.update({ where: { id: f.host.id },
    data: { publicKeyFingerprint: key().fingerprint } })
  await assert.rejects(f.transaction(tx => consumePersonalInferenceHostPrincipal(tx, f.hostInput, prepared)),
    /HOST_UNAVAILABLE/u)
})

databaseTest('configured runs consume their own immutable authorizer without lending a human tool identity', async t => {
  const f = await fixture(t)
  const runProof = await f.identity()
  const actor = { actor: { actorType: 'agent' as const, actorId: f.agent.id },
    tenant: { organizationId: f.org.id, teamId: f.team.id }, actionContext: { requestId: 'configured-original',
      authorizerOrigin: { organizationId: f.org.id, teamId: f.team.id, userId: f.user.id, uoaIdentity: runProof } } }
  const input = { actor, organizationId: f.org.id, teamId: f.team.id, ownerUserId: f.user.id,
    bound: true, humanAuthority: f.humanAuthority }
  f.outage()
  await assert.rejects(preparePersonalInferenceRunAuthority({ ...input, humanAuthority: f.admission() }),
    (error: unknown) => error instanceof Error && 'statusCode' in error && error.statusCode === 503)
  f.recover()
  const prepared = await preparePersonalInferenceRunAuthority(input)
  const requests = f.requests()
  assert.equal((await f.transaction(tx => consumePersonalInferenceRunAuthority(tx, prepared))).kind, 'uoa')
  assert.equal(f.requests(), requests)
  assert.equal('effectiveUserId' in actor.actionContext, false)
  assert.equal('uoaIdentity' in actor.actionContext, false)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: runProof.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(f.transaction(tx => consumePersonalInferenceRunAuthority(tx, prepared)), /RUN_PROOF_REQUIRED/u)
  const host = await preparePersonalInferenceHostPrincipal(f.prisma, f.hostInput, { humanAuthority: f.humanAuthority })
  assert.ok(await f.transaction(tx => consumePersonalInferenceHostPrincipal(tx, f.hostInput, host)))
  await assert.rejects(preparePersonalInferenceRunAuthority({ ...input, teamId: randomUUID() }), /ORIGIN_MISMATCH/u)
})
