import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient, type Prisma } from '@prisma/client'
import { chromium } from 'playwright-core'
import { createLocalJWKSet, exportJWK, SignJWT, jwtVerify } from 'jose'
import { contentHash, procedureBundleHash, requestHash, type MemoryRevision,
  type MemoryVerification, type RememberLearningClient } from '@remember-ninja/learning'
import { parseOrganizationId, parseTeamId, type AuthorizedActionContext } from '@nessie/schemas'
import { runLearningFixtureEvaluation } from '../tools/learning-evaluation/run.js'
import { FIXTURE_APPLICABILITY, FIXTURE_BROWSER_CONTRACT,
  type FixtureDriver } from '../tools/learning-evaluation/contract.js'
import { registerRememberSourceAuthorityRoutes } from '../src/routes/remember-source-authority.js'

// Deliberately outside test/**/*.test.ts: headless browser acceptance runs locally,
// through the explicit Turbo target, never silently in the ordinary CI API leg.
test('independent browser observations bind the real signed callback and reject forged graduation',
  { timeout: 120_000 }, async () => {
  assert.ok(process.env.DATABASE_URL, 'An exclusive migrated DATABASE_URL is required; never skip browser proof')
  const prisma = new PrismaClient()
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.CHROMIUM_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' })
  const app = Fastify()
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = await exportJWK(keys.publicKey)
  const org = parseOrganizationId(randomUUID()), team = parseTeamId(randomUUID())
  const user = randomUUID(), agent = randomUUID()
  const prefix = randomUUID()
  const grantIds: string[] = []
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user },
    tenant: { organizationId: org, teamId: team }, actionContext: { requestId: randomUUID(), teamId: team,
      uoaIdentity: { subject: prefix, organizationId: 'evaluation-org', teamId: 'evaluation-team', tokenVersion: 1 } } }
  const revision: MemoryRevision = { recordId: randomUUID(), revisionId: randomUUID(), parentRevisionId: null,
    cohort: { scope: 'personal', subject: prefix, organizationId: 'evaluation-org', teamId: 'evaluation-team', agentId: agent },
    teamId: 'evaluation-team', role: 'procedure', state: 'provisional', support: 'supported',
      execution: 'untested', risk: 'read_only',
    markdown: '# Catalogue navigation\nClear any obsolete search filter, then open the requested record.',
    canonicalHash: '', descriptor: 'Local catalogue navigation', applicability: FIXTURE_APPLICABILITY,
    manifest: { applicabilityHash: requestHash(FIXTURE_APPLICABILITY),
      requiredSections: ['Catalogue navigation'], dependencies: [],
      browserContractVersion: FIXTURE_BROWSER_CONTRACT, materialisationPolicyVersion: 'learning-v1' },
    bundleHash: '', evidence: [], createdAt: Date.now(), revalidateAfter: null, approvalRef: null }
  revision.canonicalHash = contentHash(revision.markdown)
  revision.bundleHash = procedureBundleHash(revision)
  registerRememberSourceAuthorityRoutes(app, { prisma,
    proofOptions: { key: createLocalJWKSet({ keys: [{ ...jwk, kid: 'remember-evaluation' }] }) },
    signingSettings: () => ({ authBaseUrl: 'https://identity.test', clientSecret: 'fixture-only',
      configUrl: 'https://api.nessie.works/.well-known/uoa.json', sourceDomain: 'nessie.works',
        kid: 'nessie-evaluation',
      privateKeyPem: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }),
    authorityDependencies: { liveAuthority: async () => {} },
  })
  const attest = async (verification: MemoryVerification, replay = false) => {
    const grantId = randomUUID(); grantIds.push(grantId)
    const binding = { subject: prefix, organizationId: 'evaluation-org', teamId: 'evaluation-team', tokenVersion: 1,
      localOrganizationId: org, localTeamId: team, agentId: agent, requestId: actor.actionContext.requestId,

      runId: verification.runId, destinationId: `knowledge:${agent}`, operation: 'memory.write' as const,
      bodyHash: requestHash({ endpoint: 'verify', body: verification }), grantId }
    await prisma.learningSourceGrant.create({ data: { id: grantId, binding: binding as Prisma.InputJsonObject,
      actorContext: actor as Prisma.InputJsonObject, request: { endpoint: 'verify', cohort: null },
      expiresAt: new Date(Date.now() + 30_000) } })
    const body = { binding, cohort: null, processorId: null, sources: verification.outcomeEvidence,
      revisionSources: [{ revisionId: revision.revisionId, cohort: revision.cohort,
        sources: verification.outcomeEvidence }] }
    const hash = requestHash(body)
    const now = Math.floor(Date.now() / 1000)
    const token = await new SignJWT({ requestHash: hash }).setProtectedHeader({ alg: 'RS256', typ: 'JWT',
      kid: 'remember-evaluation' })
      .setIssuer('https://api.remember.ninja').setAudience('https://api.nessie.works').setSubject(prefix)
      .setIssuedAt(now).setExpirationTime(now + 30).setJti(`${prefix}:${randomUUID()}`).sign(keys.privateKey)
    const request = { method: 'POST' as const, url: '/api/internal/remember/source-authorize',
      payload: { ...body, requestHash: hash }, headers: { 'X-Remember-Source-Request': token } }
    const response = await app.inject(request)
    assert.equal(response.statusCode, 200, response.body)
    if (replay) assert.equal((await app.inject(request)).statusCode, 403)
    const signed = await jwtVerify(response.json().decisionToken, keys.publicKey,
      { issuer: 'https://api.nessie.works', audience: 'https://api.remember.ninja' })
    return (signed.payload.decision as { verificationHash: string | null }).verificationHash
  }
  const client = { call: async (endpoint: string, body: unknown) => {
    if (endpoint === 'materialise') return { status: 'materialised', revision, dependencies: [],
      sourceGraph: [], estimatedTokens: 180 }
    assert.equal(endpoint, 'verify')
    const verification = body as MemoryVerification
    assert.equal(await attest(verification), null)
    return { acknowledged: true }
  } } as unknown as Pick<RememberLearningClient, 'call'>
  const driver = (target: string, mode: 'pass' | 'fail' | 'coached' = 'pass'): FixtureDriver => ({
    kind: 'scripted_contract_validation', next: async ({ history }) => mode === 'coached' ? { kind: 'request_human_help' }
      : mode === 'fail' ? { kind: 'done' }
        : history.length === 0 ? { kind: 'fill', label: 'Search', value: '' }
          : history.length === 1 ? { kind: 'click', label: target } : { kind: 'done' },
  })
  const input = { revisionId: revision.revisionId, bundleHash: revision.bundleHash, caseId: 'held-out-cs',
    arm: 'memory' }
  const deps = { prisma, browser, client, actorContext: actor, agentId: agent,
    driverFactory: () => driver('Náhradní součást 84') }
  try {
    await assert.rejects(runLearningFixtureEvaluation(deps, { ...input, outcome: 'pass' }), /unrecognized/i)
    await assert.rejects(runLearningFixtureEvaluation(deps, { ...input, bundleHash: 'f'.repeat(64) }),
      /changed_fixture_bundle/)
    const paired = []
    for (const arm of ['memory', 'profile', 'url']) paired.push(await runLearningFixtureEvaluation(deps,
      { ...input, arm }))
    assert.deepEqual(paired.map(result => result.verification.outcome), ['pass', 'pass', 'pass'])
    assert.ok(paired.every(result => result.verification.kind === 'held_out_evaluation'))
    assert.ok(paired.every(result => result.observation.executorKind === 'scripted_contract_validation'
      && result.observation.effectivenessClaim === false))
    assert.deepEqual(paired[0]!.observation.budget, paired[1]!.observation.budget)
    assert.deepEqual(paired[1]!.observation.budget, paired[2]!.observation.budget)
    assert.equal(new Set(paired.map(result => result.verification.runId)).size, 3)
    const passing = paired[0]!.verification
    assert.equal(await attest(passing, true), null)
    assert.equal(await attest({ ...passing, kind: 'fresh_execution' }), null)
    assert.equal(await attest({ ...passing, canonicalHash: 'e'.repeat(64) }), null)
    assert.equal(await attest({ ...passing, freshConversation: false }), null)
    // A synthetic registered-model proof exercises the attestation contract only.
    // It is never submitted to Remember or reported as a real model trial.
    const modelId = randomUUID(), modelRun = randomUUID()
    const modelObservation = { ...paired[0]!.observation, executorKind: 'model' }
    const modelHash = requestHash(modelObservation)
    const modelVerification = { ...passing, verificationId: modelId, runId: modelRun,
      outcomeEvidence: [{ kind: 'artifact' as const, id: modelId, rootId: modelId, epoch: 0, revision: modelHash }] }
    const template = await prisma.learningEvaluationProof.findUniqueOrThrow({ where: { id: passing.verificationId } })
    await prisma.learningEvaluationProof.create({ data: { ...template, id: modelId, fixtureRunId: modelRun,
      fixtureConversationId: randomUUID(), fixtureBrowserSessionId: randomUUID(),
      bodyHash: requestHash({ endpoint: 'verify', body: modelVerification }),
      verification: modelVerification as Prisma.InputJsonObject, observation: modelObservation,
        observationHash: modelHash } })
    assert.equal(await attest(modelVerification), requestHash(modelVerification))
    assert.equal(await attest({ ...modelVerification, outcome: 'fail' }), null)
    await prisma.learningEvaluationProof.delete({ where: { id: modelId } })
    const failed = await runLearningFixtureEvaluation({ ...deps,
      driverFactory: () => driver('unused', 'fail') }, input)
    assert.equal(failed.verification.outcome, 'fail')
    assert.equal(await attest({ ...failed.verification, outcome: 'pass' }), null)
    const coached = await runLearningFixtureEvaluation({ ...deps,
      driverFactory: () => driver('unused', 'coached') }, input)
    assert.equal(coached.verification.outcome, 'unknown')
    assert.equal(coached.verification.interventions, 1)
    assert.equal(await attest({ ...coached.verification, outcome: 'pass', interventions: 0 }), null)
    const recovered = await runLearningFixtureEvaluation({ ...deps,
      driverFactory: () => driver('Pièce de rechange 63') }, { ...input, caseId: 'held-out-recovery' })
    assert.equal(recovered.verification.outcome, 'pass')
    const proofs = await prisma.learningEvaluationProof.findMany({ where: { organizationId: org } })
    assert.equal(proofs.length, 6)
    assert.equal(new Set(proofs.map(proof => proof.conversationId)).size, 6)
    assert.equal(new Set(proofs.map(proof => proof.browserSessionId)).size, 6)
    assert.ok(proofs.every(proof => !JSON.stringify(proof).includes(revision.markdown)))
    await prisma.learningEvaluationProof.update({ where: { id: passing.verificationId },
      data: { revokedAt: new Date() } })
    assert.equal(await attest(passing), null)
  } finally {
    await app.close(); await browser.close()
    await prisma.learningEvaluationProof.deleteMany({ where: { organizationId: org } })
    await prisma.learningSourceGrant.deleteMany({ where: { id: { in: grantIds } } })
    await prisma.learningAuthorityRequest.deleteMany({ where: { jti: { startsWith: `${prefix}:` } } })
    await prisma.$disconnect()
  }
})

test('model adapter sends full guidance and live multilingual observation through the metered inference seam', async () => {
  const { createLearningFixtureModelDriver } = await import('../tools/learning-evaluation/model-driver.js')
  const requests: unknown[] = []
  const driver = createLearningFixtureModelDriver(async request => {
    requests.push(request)
    return { outputText: JSON.stringify({ kind: 'click', label: '青い部品 27' }), invocations: [] }
  })
  const input = { conversationId: randomUUID(), instructions: 'Full frozen root and required instruction bytes.',
    goal: 'Otevři zvolený záznam.', snapshot: '青い部品 27', history: [] }
  assert.deepEqual(await driver.next(input), { kind: 'click', label: '青い部品 27' })
  assert.match(JSON.stringify(requests), /Full frozen root and required instruction bytes/)
  assert.match(JSON.stringify(requests), /青い部品 27/)
  // Valid complete guidance can exceed 4,000 bytes while staying below 4,000 tokens.
  const large = { ...input, instructions: '指示'.repeat(3000) }
  assert.deepEqual(await driver.next(large), { kind: 'click', label: '青い部品 27' })
  const beforeOverflow = requests.length
  await assert.rejects(driver.next({ ...input, instructions: 'x'.repeat(16_000) }),
    /evaluation_complete_context_exceeds_budget/)
  assert.equal(requests.length, beforeOverflow, 'Oversized context must fail before inference')
  const invalid = createLearningFixtureModelDriver(async () => ({
    outputText: JSON.stringify({ kind: 'done', outcome: 'pass' }), invocations: [],
  }))
  await assert.rejects(invalid.next(input))
})
