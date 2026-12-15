import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const executedProductRevision = '12339d0509d7a212a9953a862fbe8f2b6a6e1e81'
const frozenInventoryRevision = '4ba01e00e2b19fa4be0857f4598d43445d98a629'
const key = ['09.05', 'worker-reply', 'authenticated-effective-human',
  'withhold-exact-space-reply-without-a-resolved-human', 'publication', 'authorized-reply-destination']
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')

test('the real completion writer withholds a retained exact-space reply without a source reader',
  { timeout: 360_000 }, async t => {
    assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
    const db = new URL(process.env.DATABASE_URL ?? '')
    assert.equal(db.protocol, 'postgresql:')
    assert.equal(db.hostname, '127.0.0.1')
    assert.equal(db.pathname, '/minis_permissions_exact_space_publication_test')
    assert.ok(!db.searchParams.has('host'))
    const output = process.env.NESSIE_EXACT_SPACE_PUBLICATION_EVIDENCE
    assert.ok(output)
    mkdirSync(output)
    const fixtureRevision = git('rev-parse', 'HEAD')
    assert.equal(git('status', '--porcelain', '--untracked-files=no'), '')
    assert.equal(git('merge-base', executedProductRevision, fixtureRevision), executedProductRevision)
    const changes = git('diff', '--name-only', executedProductRevision, fixtureRevision).split(/\r?\n/)
    assert.ok(changes.every(file => file.startsWith('worker/test-harness/')))
    const inventory = execFileSync('git', ['show',
      frozenInventoryRevision + ':docs/testing/agent-permissions/candidate-87a889cd-key-delta.json'])
    assert.ok(inventory.toString().includes(JSON.stringify(key)))
    const sourceFiles = ['worker/src/run/execute/run-job-admission.ts', 'worker/src/run/execute/completion.ts',
      'worker/src/run/execute/context-source-authority.ts', 'worker/src/run/execute/exact-space-publication.ts',
      'api/src/routes/threads.ts', 'api/src/services/message-read-model.ts']
    const provenance = {
      frozenInventoryRevision, executedProductRevision, fixtureRevision, key, inventorySha256: hash(inventory),
      fixtureSha256: hash(readFileSync(new URL(import.meta.url))),
      productBlobs: Object.fromEntries(sourceFiles.map(file => [file, git('rev-parse', fixtureRevision + ':' + file)])),
    }
    const files: { file: string; sha256: string }[] = []
    const save = (file: string, value: unknown) => {
      const bytes = JSON.stringify(value, null, 2) + '\n'
      writeFileSync(join(output, file), bytes, { flag: 'wx', mode: 0o600 })
      files.push({ file, sha256: hash(bytes) })
    }
    t.after(() => save('index.json', { provenance, files }))
    Object.assign(process.env, { NESSIE_DB_URL: process.env.DATABASE_URL, NESSIE_MODEL_PROVIDER: 'openai',
      NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_BASE_URL: 'http://127.0.0.1:9/v1',
      NESSIE_MODEL_API_KEY: 'fixture-only', OPENAI_API_KEY: 'fixture-only' })
    const { setupTriggerResources } = await import('../test/db/trigger-resource-fixture.js')
    const { triggerResourceApi } = await import('../../api/test/fixtures/trigger-resource-api.js')
    const { registerThreadRoutes } = await import('../../api/src/routes/threads.js')
    const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
    const { PrismaClient } = await import('@prisma/client')
    const { startMockPipeline } = await import('./pipeline.js')
    const { completeRunExecution } = await import('../src/run/execute/completion.js')
    const { admitRunJob } = await import('../src/run/execute/run-job-admission.js')
    const { createNestedRunAuthority } = await import('../src/run/execute/nested-manual-authority.js')
    const { resolveEffectiveUserId } = await import('../src/run/pa-tools/access.js')
    const { claimRunForExecution, releaseExecutorFence, withRunExecutorFence } =
      await import('../src/run/execute/lifecycle.js')
    const { ensureRunPlanContext } = await import('../src/run/plans.js')

    const fixture = await setupTriggerResources(t)
    const { prisma, scope } = fixture
    const pipeline = await startMockPipeline({ workers: 0 })
    t.after(() => pipeline.stop())
    const observer = new PrismaClient()
    t.after(() => observer.$disconnect())
    const api = await triggerResourceApi(t, scope, fixture.authorId, { register(app, deps) {
      registerThreadRoutes(app, { ...deps, personDisplays: createLivePersonDisplayResolver() })
    } })
    const phases = await Promise.all((['private', 'team'] as const).map(async visibility => ({
      visibility, thread: await prisma.thread.create({ data: { channelId: scope.channelId } }),
    })))
    const body = 'Exact-space publication fixture: ' + fixture.restrictedText
    save('plan.json', { provenance, phases, expectedBodySha256: hash(body), pageId: fixture.restrictedPage.id,
      spaceId: fixture.privateSpaceId, sourceVersionId: fixture.restrictedPage.latestVersion?.id,
      completionInput: 'Replay exact version and basis measured by the native read at the completion boundary',
      signedComparator: 'GET exact source page and GET committed destination replies as the effective human',
      unresolvedComparator: 'No authenticated agent REST publication or same-agent recipient credential is used' })
    const page = await api.observeRead(fixture.restrictedPage.id)
    save('signed-page.json', { status: page.status, requestId: page.requestId, bodySha256: hash(page.body) })
    assert.equal(page.status, 200)
    assert.ok(page.body.includes(fixture.restrictedText))

    let retained: Awaited<ReturnType<typeof fixture.assertResources>>['sourceReceipt'] | undefined
    for (const { thread, visibility } of phases) {
      const delivery = await fixture.fire(thread.id, 'scheduled', visibility)
      const run = await prisma.run.findUniqueOrThrow({ where: { triggerDeliveryId: delivery.id } })
      const probe = await fixture.assertResources(run.id, visibility, visibility === 'private')
      if (visibility === 'private') retained = probe.sourceReceipt
      assert.ok(retained?.basis.some(source => source.scopeType === 'space' && source.scopeId === fixture.privateSpaceId))
      const version = retained.versions.find(source => source.kind === 'knowledge_version'
        && source.id === fixture.restrictedPage.latestVersion?.id)
      assert.ok(version)
      const payload = await fixture.queuedPayload(run.id)
      const admission = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId: payload.runId } })
      assert.equal(admission.verified, true)
      assert.ok(admission.triggerDeliveryIds.includes(delivery.id))
      const deps = { ...pipeline.deps, assertHumanAuthority:
        createNestedRunAuthority(pipeline.deps, payload.actorContext, payload.runId) }
      const admitted = await admitRunJob(deps, payload, { attempt: 1, maxAttempts: 1 })
      assert.ok(admitted)
      const { context } = admitted
      context.assertHumanAuthority = deps.assertHumanAuthority
      context.humanAuthorityAdmission = deps.humanAuthorityAdmission
      context.uoaAssuranceResolver = deps.uoaAssuranceResolver
      const effectiveUserId = resolveEffectiveUserId({ actorContext: payload.actorContext })
      assert.equal(effectiveUserId, visibility === 'private' ? scope.userId : null)
      // Supply the receipt at the writer seam. The team probe cannot acquire
      // this source or its bytes, and the test does not send them to any provider.
      context.consumedSources.addAll([{ scopeType: 'space', scopeId: fixture.privateSpaceId }])
      context.consumedSources.recordAdmittedVersion?.(version)
      const plan = await ensureRunPlanContext(prisma, { runId: payload.runId, agentId: scope.agentId,
        organizationId: scope.organizationId, channelId: scope.channelId, goal: 'Publish the exact-space fixture',
        createdByActorId: payload.actorContext.actor.actorId, createdByActorType: payload.actorContext.actor.actorType })
      let refusal: string | undefined
      await withRunExecutorFence(payload.runId, async () => {
        const claim = await claimRunForExecution(prisma, payload.runId)
        assert.ok(claim.claimed)
        try {
          await completeRunExecution(deps, payload, context, plan, {
            responseText: body, invocations: [], iterations: 1, memories: [], toolCallsUsed: 0,
          })
        } catch (error) {
          if (visibility === 'private') throw error
          refusal = error instanceof Error ? error.message : String(error)
        } finally {
          releaseExecutorFence(payload.runId)
        }
      })

      const storage = await observer.$transaction(async tx => {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`
        const messages = await tx.message.findMany({ where: { threadId: thread.id, role: 'assistant' },
          select: { id: true, content: true, rootMessageId: true, basisScopes: true } })
        const followup = await tx.queueJob.findUnique({ where: { idempotencyKey: 'run-completion-followup:' + payload.runId },
          select: { id: true } })
        return { messages, followup, run: await tx.run.findUniqueOrThrow({
          where: { id: payload.runId }, select: { status: true },
        }) }
      })
      const reply = storage.messages.find(message => message.content === body)
      const route = '/api/v1/messaging/threads/' + thread.id + '/messages'
      const read = await api.request('GET', route + (reply?.rootMessageId ? '?rootMessageId=' + reply.rootMessageId : ''))
      save(visibility + '.json', { provenance, deliveryId: delivery.id, runId: payload.runId,
        verified: admission.verified, workerActor: payload.actorContext.actor, effectiveUserId, probe, version, refusal,
        storage, independentObserverSha256: hash(JSON.stringify(storage)), signedDestination: {
          requestId: read.requestId, status: read.status, bodySha256: hash(read.body), containsProtectedReply: read.body.includes(body),
        } })
      assert.equal(read.status, 200)
      if (visibility === 'private') {
        assert.equal(storage.run.status, 'completed')
        assert.ok(storage.followup)
        assert.ok(reply?.basisScopes.some(source => source.scopeType === 'space' && source.scopeId === fixture.privateSpaceId))
        assert.ok(read.body.includes(body))
      } else {
        assert.match(refusal ?? '', /retained context source was revoked|admitted document space is no longer readable/i)
        assert.deepEqual(storage.messages, [])
        assert.equal(storage.followup, null)
        assert.equal(storage.run.status, 'running')
        assert.equal(read.body.includes(body), false)
      }
    }
  })
