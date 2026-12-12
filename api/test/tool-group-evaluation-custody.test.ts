import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { createUoaAssuranceResolver, encryptWithKeyRing, toEncryptionKeyRing,
  UoaOrgRequestRejectedError } from '@nessie/runtime'
import { registerInferenceModelCatalogRoutes } from '../src/routes/inference-model-catalog.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'
import { requireToolGroupEvaluationAuthority, ToolGroupEvaluationError } from '../src/services/tool-group-evaluation-authority.js'

test('model-route composition retains the owning resolver for a modern original session and refuses invalid custody', async t => {
  const f = evaluationFixture()
  delete f.actor.actionContext.effectiveUserId
  const identity = f.actor.actionContext.uoaIdentity!
  const ring = toEncryptionKeyRing('isolated-evaluation-custody-fixture')
  const sealed = encryptWithKeyRing(ring, 'uoa.assurance', 'synthetic-evaluation-custody-reference')
  const valid = { id: identity.assuranceCredentialId!, ...identity, clientDomain: 'nessie.example.test',
    ...sealed, expiresAt: new Date(Date.now() + 60_000), revokedAt: null as Date | null }
  let stored: typeof valid | null = valid
  let custodyReads = 0
  const owningResolver = createUoaAssuranceResolver({ uoaAssuranceCredential: { findUnique: async ({ where }: {
    where: { id: string }
  }) => {
    custodyReads += 1
    assert.equal(where.id, identity.assuranceCredentialId)
    return stored
  } } } as never, ring)
  // This is the same prepared-factory seam index.ts receives from serverContext.authorizeUoa.
  // The real owning resolver decrypts and checks the exact immutable modern credential; there is no fallback.
  const preparedAuthorize: typeof f.deps.authorize = async (organizationId, current) => {
    assert.equal(organizationId, identity.organizationId)
    assert.equal(current?.assuranceCredentialId, identity.assuranceCredentialId)
    assert.ok(current && current.tokenVersion !== null)
    try {
      const reference = await owningResolver({ ...current, tokenVersion: current.tokenVersion })
      assert.equal(reference, 'synthetic-evaluation-custody-reference')
      return { status: 'allowed', role: 'admin', externalTeamIds: [identity.teamId] }
    } catch (error) {
      if (error instanceof UoaOrgRequestRejectedError) return { status: 'forbidden' }
      throw error
    }
  }
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('preHandler', async request => { request.authenticatedWith = 'session' })
  registerInferenceModelCatalogRoutes(app, { ...f.deps, authorize: preparedAuthorize,
    requireActorContext: () => f.actor, requireOrgAdmin: () => true })
  const get = () => app.inject({ method: 'GET', url: '/api/v1/inference/tool-group-evaluations/manifest' })
  assert.equal((await get()).statusCode, 200)
  assert.equal(custodyReads, 1)
  for (const invalid of [null, { ...valid, expiresAt: new Date(0) }, { ...valid, teamId: randomUUID() },
    { ...valid, subject: randomUUID() }, { ...valid, revokedAt: new Date() }]) {
    stored = invalid as typeof stored
    const refused = await get()
    assert.equal(refused.statusCode, 403, refused.body)
    assert.equal(refused.json().error.code, 'EVALUATION_TEAM_REQUIRED')
  }
  assert.equal(custodyReads, 6, 'every fresh route check uses the prepared owning custody resolver')
  assert.equal(f.calls.length, 0)
  assert.equal(f.rows.length, 0)
})

test('a missing prepared instance authorizer fails closed instead of using a legacy global helper', async t => {
  const f = evaluationFixture()
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('preHandler', async request => { request.authenticatedWith = 'session' })
  registerInferenceModelCatalogRoutes(app, { ...f.deps, authorize: undefined as never,
    requireActorContext: () => f.actor, requireOrgAdmin: () => true })
  const response = await app.inject({ method: 'GET', url: '/api/v1/inference/tool-group-evaluations/manifest' })
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error.code, 'EVALUATION_AUTHORITY_UNAVAILABLE')
  assert.equal(f.calls.length, 0)
})

test('evaluation admission retains sanitized UOA status and public code through its top-level error', async () => {
  const f = evaluationFixture()
  for (const status of ['unavailable', 'forbidden'] as const) {
    const authorityFailure = { kind: 'http' as const, statusCode: status === 'unavailable' ? 500 : 403,
      publicCode: status === 'unavailable' ? 'CONFIG_FETCH_FAILED' : 'SSO_TEAM_REAUTH_REQUIRED',
      body: 'private-body', headers: { authorization: 'private-token' }, subject: 'private-person' }
    await assert.rejects(requireToolGroupEvaluationAuthority({ prisma: f.deps.prisma, actor: f.actor,
      ledgerIdentity: f.deps.ledgerIdentity, authorize: async () => ({ status, authorityFailure }) }), (error: unknown) => {
      assert.ok(error instanceof ToolGroupEvaluationError)
      assert.equal(error.code, status === 'unavailable' ? 'EVALUATION_AUTHORITY_UNAVAILABLE' : 'EVALUATION_TEAM_REQUIRED')
      assert.deepEqual(error.authorityFailure, { kind: 'http', statusCode: authorityFailure.statusCode,
        publicCode: authorityFailure.publicCode })
      assert.equal(JSON.stringify(error).includes('private'), false)
      return true
    })
  }
  assert.equal(f.calls.length, 0)
  assert.equal(f.rows.length, 0)
})

test('evaluation admission rejects wrong-team, withdrawn membership and expired original assurance before spend', async () => {
  for (const mode of ['wrong-team', 'withdrawn', 'expired-assurance'] as const) {
    const f = evaluationFixture()
    let authorityReads = 0
    const authorize: typeof f.deps.authorize = async () => {
      authorityReads += 1
      return mode === 'wrong-team' ? { status: 'allowed', role: 'admin', externalTeamIds: [randomUUID()] }
        : { status: 'forbidden', authorityFailure: { kind: 'http', statusCode: 403,
          publicCode: mode === 'expired-assurance' ? 'SSO_TEAM_REAUTH_REQUIRED' : 'SUBJECT_REVOKED' } }
    }
    await assert.rejects(requireToolGroupEvaluationAuthority({ prisma: f.deps.prisma, actor: f.actor,
      ledgerIdentity: f.deps.ledgerIdentity, authorize, spend: true, baseUrl: f.deps.config.baseUrl }),
    { code: 'EVALUATION_TEAM_REQUIRED' })
    assert.equal(authorityReads, 1)
    assert.equal(f.signed.length, 0)
    assert.equal(f.calls.length, 0)
    assert.equal(f.rows.length, 0)
  }
})
