import { recoverClientsQuestionAnswer } from '../../worker/src/control/clients-question-recovery.js'
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { decodeClientsReplyToken, prepareCommsQuestionReplyAuthority } from '@nessie/team-admin'
import type { UoaRosterDeps } from '@nessie/team-admin'
import { resolveLiveEntitlementDecision, UoaEntitlementAuthorizationError,
  QueueRetryAfterError, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { wakeClientsConversation } from '../../worker/src/control/clients-reply-run.js'
import { receipt, withQuestion } from './clients-question-fixture.js'
import { message } from '../../worker/test/db/clients-email-fixture.js'
import type { MailFixtureOptions } from '../../worker/test/db/clients-email-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://uoa.example.test', clientSecret: 'synthetic-question-test',
  configUrl: 'https://nessie.example.test/config', sourceDomain: 'nessie.example.test', kid: 'fixture',
  privateKeyPem: keys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString() }
const rosterSettings = {
  UOA_BASE_URL: 'https://uoa.example.test',
  UOA_DOMAIN: 'nessie.example.test',
  UOA_CONFIG_URL: 'https://nessie.example.test/config',
  UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.example.test/auth/callback',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString())
    .toString('base64'),
  UOA_CONFIG_JWT_KID: 'fixture',
  UOA_CLIENT_SECRET: 'synthetic-question-test',
}
const withRosterSettings = async (run: () => Promise<void>): Promise<void> => {
  const previous = Object.fromEntries(Object.keys(rosterSettings).map(name => [name, process.env[name]]))
  Object.assign(process.env, rosterSettings)
  try {
    await run()
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}
const rosterDeps: UoaRosterDeps = {
  resolveHost: async () => ['8.8.8.8'],
  fetchImpl: async (_input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
    assert.ok(assertion, 'the exact-team roster uses the signed live subject assertion')
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()) as { sub: string }
    return new Response(JSON.stringify({ data: [{ subject: claims.sub, status: 'ACTIVE',
      displayName: 'Current UOA Person', role: 'member', orgRole: 'owner' }] }), { status: 200 })
  },
}
const fixtureEntitlementDeps: ResolveLiveEntitlementsDeps = {
  settings,
  resolveHost: async () => ['8.8.8.8'] as never,
  fetchImpl: (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
    assert.ok(assertion, 'the canonical runtime must authenticate its live org read')
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
    return new Response(JSON.stringify({ org: { org_id: claims.active.orgId,
      org_role: 'owner', teams: [claims.active.teamId] } }), { status: 200 })
  }) as never,
}
const resolveFixtureEntitlements: NonNullable<MailFixtureOptions['resolveEntitlements']> = (prisma, input) =>
  resolveLiveEntitlementDecision(prisma, input, fixtureEntitlementDeps)

type HeldEndpointLock = { pid: number; classid: string; objid: string; objsubid: number }

const endpointLockWaiterExists = async (prisma: PrismaClient, held: HeldEndpointLock): Promise<boolean> => {
  const rows = await prisma.$queryRaw<{ waiting: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM pg_locks
      WHERE locktype = 'advisory' AND granted = false
        AND classid = ${held.classid}::oid AND objid = ${held.objid}::oid
        AND objsubid = ${held.objsubid}
        AND ${held.pid} = ANY(pg_blocking_pids(pid))
    ) AS waiting`
  return rows[0]?.waiting === true
}

for (const failure of ['none', 'team_revoked', 'issuer_revoked', 'epoch_changed', 'unavailable'] as const) {
  databaseTest(`bound customer answer revalidates the unattended issuer: ${failure}`, async () => {
    await withRosterSettings(() => withQuestion(async f => {
      const { cardId } = await f.ask()
      assert.equal((await f.share(cardId)).statusCode, 200)
      await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
      const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
      assert.deepEqual(await wakeClientsConversation(f.prisma, {
        conversationId: f.conversation.id, questionAnswerId: question.id,
      }, fixtureEntitlementDeps), { kind: 'started' })
      const run = await f.prisma.run.findFirstOrThrow({ where: { agentId: f.agentId,
        id: { not: f.initialRun.id } }, orderBy: { createdAt: 'desc' } })
      const token = decodeClientsReplyToken(await receipt(f.contextFor(run.id)))
      assert.ok(token)
      const externalOrgId = f.boundUoa!.externalOrgId
      const externalTeamId = f.boundUoa!.externalTeamId
      const staffSubject = (await f.prisma.organizationPrincipal.findUniqueOrThrow({ where: {
        organizationId_userId: { organizationId: f.organizationId, userId: f.staff.id },
      } })).uoaSub
      assert.ok(await f.prisma.integratedProduct.findUnique({ where: { slug: 'nessie' } }),
        'the migrated database already owns its canonical Nessie product')
      assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0,
        'the bound fixture has no copied organization membership rows')
      assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.teamId } }), 0,
        'the bound fixture has no copied team membership rows')
      let locked = false
      let reads = 0
      const deps: ResolveLiveEntitlementsDeps = { settings,
        resolveHost: async () => ['8.8.8.8'] as never,
        fetchImpl: (async (_url: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
          assert.equal(locked, false, 'fresh UOA reads must happen before transport locks')
          reads++
          const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')!
          const subject = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()).sub
          if (subject === staffSubject && failure === 'unavailable') return new Response('', { status: 503 })
          const teams = subject === staffSubject && failure === 'team_revoked' ? [] : [externalTeamId]
          return new Response(JSON.stringify({ org: { org_id: externalOrgId, org_role: 'owner', teams } }))
        }) as never }
      if (failure === 'issuer_revoked') await f.prisma.productAccountLink.update({ where: {
        organizationId_userId_productSlug: {
          organizationId: f.organizationId, userId: f.staff.id, productSlug: 'nessie',
        },
      }, data: { status: 'revoked' } })
      const prepare = () => prepareCommsQuestionReplyAuthority(f.prisma, { organizationId: f.organizationId,
        agentId: f.agentId, runId: run.id, purpose: CLIENTS_REPLY_PURPOSE, conversationId: f.conversation.id,
        receipt: token }, deps)
      if (failure === 'issuer_revoked') {
        await assert.rejects(prepare(), error =>
          error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied')
      } else if (failure === 'unavailable') {
        await assert.rejects(prepare(), error =>
          error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
      } else {
        const authority = await prepare()
        assert.ok(authority)
        const preparedReads = reads
        if (failure === 'epoch_changed') await f.prisma.productAccountLink.update({ where: {
          organizationId_userId_productSlug: {
            organizationId: f.organizationId, userId: f.staff.id, productSlug: 'nessie',
          },
        }, data: { uoaTokenVersion: 5 } })
        locked = true
        assert.equal(await authority(f.prisma), failure === 'none')
        assert.equal(reads, preparedReads, 'consumption never refreshes or falls back to HTTP under locks')
      }
      locked = false
      await f.prisma.run.update({ where: { id: run.id }, data: { status: 'failed', finishedAt: new Date() } })
      const task = await f.prisma.task.findFirstOrThrow({ where: { runId: run.id } })
      await f.prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'run.failed',
        payload: { message: 'UOA_AUTHORIZATION_DENIED' } } })
      const recovered = await recoverClientsQuestionAnswer(f.prisma, question.id, deps)
        .catch(error => { assert.match(error.message, /UOA_AUTHORIZATION|question|authority/); return null })
      assert.equal(Boolean(recovered), failure === 'none' || failure === 'epoch_changed',
        'recovery needs a new fresh bound proof; a stale epoch proof never acts, but fresh reauthorization may recover')
      assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id,
        kind: 'outbound' } }), 0, 'revoked/unavailable authority never queues SMTP')
    }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
      resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
  })
}

databaseTest('bound customer answer consumes UOA receipts before waiting on the endpoint lock', async () => {
  await withRosterSettings(() => withQuestion(async f => {
    const { cardId } = await f.ask()
    let releaseLock!: () => void
    let acquiredLock!: () => void
    let rejectAcquired!: (reason?: unknown) => void
    const release = new Promise<void>(resolve => { releaseLock = resolve })
    const acquired = new Promise<void>((resolve, reject) => {
      acquiredLock = resolve
      rejectAcquired = reject
    })
    let heldEndpointLock: HeldEndpointLock | undefined
    const holder = f.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${f.endpointId}))`
      const locks = await tx.$queryRaw<HeldEndpointLock[]>`
        SELECT pid, classid::text AS classid, objid::text AS objid, objsubid
        FROM pg_locks
        WHERE pid = pg_backend_pid() AND locktype = 'advisory' AND granted = true
          AND classid = ((hashtext(${f.endpointId})::bigint >> 32) & 4294967295)::oid
          AND objid = (hashtext(${f.endpointId})::bigint & 4294967295)::oid AND objsubid = 1`
      heldEndpointLock = locks[0]
      assert.ok(heldEndpointLock, 'the holder owns the endpoint advisory lock')
      acquiredLock()
      await release
    }, { timeout: 10_000 }).catch(error => {
      rejectAcquired(error)
      throw error
    })
    let sharing: Promise<{ statusCode: number }> | undefined
    let earlyResponse: { statusCode: number; body: string } | undefined
    let blocked = false
    try {
      await acquired
      sharing = f.share(cardId).then(response => {
        earlyResponse = response
        return response
      })
      for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
        blocked = await endpointLockWaiterExists(f.prisma, heldEndpointLock!)
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 25))
      }
      assert.equal(blocked, true,
        `the request reached the held endpoint lock (early response: ${earlyResponse?.statusCode ?? 'pending'} ${earlyResponse?.body ?? ''})`)
      await new Promise(resolve => setTimeout(resolve, 1_250))
    } finally {
      releaseLock()
      await holder
      await sharing?.catch(() => undefined)
    }
    assert.equal((await sharing!).statusCode, 200,
      'a receipt consumed before lock acquisition remains usable for the same transaction recheck')
  }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
    resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
})

databaseTest('bound customer answer refuses an answerer epoch change while waiting on the endpoint lock', async () => {
  await withRosterSettings(() => withQuestion(async f => {
    const { cardId } = await f.ask()
    let releaseLock!: () => void
    let acquiredLock!: () => void
    let rejectAcquired!: (reason?: unknown) => void
    const release = new Promise<void>(resolve => { releaseLock = resolve })
    const acquired = new Promise<void>((resolve, reject) => {
      acquiredLock = resolve
      rejectAcquired = reject
    })
    let heldEndpointLock: HeldEndpointLock | undefined
    const holder = f.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${f.endpointId}))`
      const locks = await tx.$queryRaw<HeldEndpointLock[]>`
        SELECT pid, classid::text AS classid, objid::text AS objid, objsubid
        FROM pg_locks
        WHERE pid = pg_backend_pid() AND locktype = 'advisory' AND granted = true
          AND classid = ((hashtext(${f.endpointId})::bigint >> 32) & 4294967295)::oid
          AND objid = (hashtext(${f.endpointId})::bigint & 4294967295)::oid AND objsubid = 1`
      heldEndpointLock = locks[0]
      assert.ok(heldEndpointLock, 'the holder owns the endpoint advisory lock')
      await tx.productAccountLink.update({ where: { organizationId_userId_productSlug: {
        organizationId: f.organizationId, userId: f.staff.id, productSlug: 'nessie',
      } }, data: { uoaTokenVersion: { increment: 1 } } })
      acquiredLock()
      await release
    }, { timeout: 10_000 }).catch(error => {
      rejectAcquired(error)
      throw error
    })
    let sharing: Promise<{ statusCode: number }> | undefined
    let blocked = false
    try {
      await acquired
      sharing = f.share(cardId)
      for (let attempt = 0; attempt < 100 && !blocked; attempt++) {
        blocked = await endpointLockWaiterExists(f.prisma, heldEndpointLock!)
        if (!blocked) await new Promise(resolve => setTimeout(resolve, 25))
      }
      assert.equal(blocked, true, 'the answer request reached the held endpoint lock')
      await new Promise(resolve => setTimeout(resolve, 1_250))
    } finally {
      releaseLock()
      await holder
      await sharing?.catch(() => undefined)
    }
    const result = await sharing!
    assert.notEqual(result.statusCode, 200,
      'a changed answerer binding cannot retain authority across the lock wait')
    const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
    assert.equal(question.answeredAt, null)
    assert.equal(question.answerNoteId, null)
  }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
    resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
})

databaseTest('bound email wake pauses after responder revocation while monitor authority remains live', async () => {
  await withRosterSettings(() => withQuestion(async f => {
    const { cardId } = await f.ask()
    assert.equal((await f.share(cardId)).statusCode, 200)
    await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpointId,
      userId: f.staff.id, role: 'manager', grantedByUserId: f.staff.id } })
    await f.prisma.commsEndpointAgentAccess.update({
      where: { endpointId_agentId: { endpointId: f.endpointId, agentId: f.agentId } },
      data: { grantedByUserId: f.staff.id },
    })
    await f.prisma.commsEndpointGrant.delete({ where: { endpointId_userId: {
      endpointId: f.endpointId, userId: f.staff.id,
    } } })

    const result = await wakeClientsConversation(
      f.prisma,
      { conversationId: f.conversation.id },
      fixtureEntitlementDeps,
    )
    assert.deepEqual(result, { kind: 'skipped', reason: 'authority_lost' })
    const paused = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: f.conversation.id },
      select: { automationPausedReason: true } })
    assert.equal(paused.automationPausedReason, 'authority',
      'the bound monitor remains able to import, but the responder is paused')
    assert.equal(await f.prisma.run.count({ where: { agentId: f.agentId } }), 1,
      'a revoked responder never receives a wake')
  }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
    resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
})

databaseTest('bound email wake retries an unavailable authority read without pausing or claiming work', async () => {
  await withRosterSettings(() => withQuestion(async f => {
    const { cardId } = await f.ask()
    assert.equal((await f.share(cardId)).statusCode, 200)
    await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpointId,
      userId: f.staff.id, role: 'manager', grantedByUserId: f.staff.id } })
    await f.prisma.commsEndpointAgentAccess.update({
      where: { endpointId_agentId: { endpointId: f.endpointId, agentId: f.agentId } },
      data: { grantedByUserId: f.staff.id },
    })
    const unavailable: ResolveLiveEntitlementsDeps = { ...fixtureEntitlementDeps,
      fetchImpl: async () => new Response('{}', { status: 503 }) }

    await assert.rejects(wakeClientsConversation(f.prisma, { conversationId: f.conversation.id }, unavailable),
      error => error instanceof QueueRetryAfterError)
    const current = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: f.conversation.id },
      select: { automationPausedAt: true, automationPausedReason: true } })
    assert.equal(current.automationPausedAt, null)
    assert.equal(current.automationPausedReason, null)
    assert.equal(await f.prisma.run.count({ where: { agentId: f.agentId } }), 1,
      'an unavailable read leaves the queued wake recoverable and creates no run')
  }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
    resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
})

databaseTest('bound email wake settles cleanly when its responder was removed before lock acquisition', async () => {
  await withRosterSettings(() => withQuestion(async f => {
    const { cardId } = await f.ask()
    assert.equal((await f.share(cardId)).statusCode, 200)
    await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    await f.prisma.commsEndpointAgentAccess.delete({
      where: { endpointId_agentId: { endpointId: f.endpointId, agentId: f.agentId } },
    })

    assert.deepEqual(await wakeClientsConversation(f.prisma, { conversationId: f.conversation.id },
      fixtureEntitlementDeps), { kind: 'skipped', reason: 'no_responder' })
    const current = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: f.conversation.id },
      select: { automationPausedAt: true, automationPausedReason: true } })
    assert.equal(current.automationPausedAt, null)
    assert.equal(current.automationPausedReason, null)
    assert.equal(await f.prisma.run.count({ where: { agentId: f.agentId } }), 1,
      'a removed responder needs no authorization read and receives no run')
  }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
    resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
})

databaseTest('bound email intake continues for its live monitor when a responder grant is revoked', async () => {
  await withRosterSettings(() => withQuestion(async f => {
    const { cardId } = await f.ask()
    assert.equal((await f.share(cardId)).statusCode, 200)
    await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    await f.prisma.commsEndpointGrant.create({ data: { endpointId: f.endpointId,
      userId: f.staff.id, role: 'manager', grantedByUserId: f.staff.id } })
    await f.prisma.commsEndpointAgentAccess.update({
      where: { endpointId_agentId: { endpointId: f.endpointId, agentId: f.agentId } },
      data: { grantedByUserId: f.staff.id },
    })
    await f.prisma.commsEndpointGrant.delete({ where: { endpointId_userId: {
      endpointId: f.endpointId, userId: f.staff.id,
    } } })

    const imported = await f.sync([message({ id: 'provider-message-after-revocation' })])
    assert.equal(imported.importedMessages, 1, 'the still-authorized mailbox monitor imports the customer message')
    const paused = await f.prisma.commsConversation.findUniqueOrThrow({ where: { id: f.conversation.id },
      select: { automationPausedReason: true } })
    assert.equal(paused.automationPausedReason, 'authority')
    assert.equal(await f.prisma.run.count({ where: { agentId: f.agentId } }), 1,
      'the revoked responder is not given a run')
  }, { boundUoa: true, resolveEntitlements: resolveFixtureEntitlements,
    resolveEntitlementDeps: fixtureEntitlementDeps, uoaRosterDeps: rosterDeps }))
})
