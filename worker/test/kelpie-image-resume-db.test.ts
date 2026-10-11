import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { ProviderMessage } from '@nessie/runtime'
import { KELPIE_JOB_TOOL_ID } from '@nessie/runtime'
import { claimKelpieConnection, createKelpieJob, pollKelpieCommands,
  recordKelpieEvent, trustedKelpieImageReference } from '@nessie/runtime/kelpie'
import { resolveLiveEntitlementDecision } from '../../packages/runtime/src/uoa-live-entitlements.js'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { renderPromptImages, type ToolImageSource } from '../src/run/message-attachments.js'
import { buildToolImagesMessage } from '../src/run/tool-images.js'
import { kelpieTool } from '../src/run/kelpie-tools.js'
import { fileServiceFor } from '../src/run/file-service.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const screenshot = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03])

dbTest('a Kelpie screenshot receipt resumes into a new run, reads through FileService, and stays run-scoped', async t => {
  const storagePath = await mkdtemp(join(tmpdir(), 'nessie-kelpie-image-resume-'))
  const previousStoragePath = process.env.NESSIE_STORAGE_LOCAL_PATH
  process.env.NESSIE_STORAGE_LOCAL_PATH = storagePath
  t.after(async () => {
    if (previousStoragePath === undefined) delete process.env.NESSIE_STORAGE_LOCAL_PATH
    else process.env.NESSIE_STORAGE_LOCAL_PATH = previousStoragePath
    await rm(storagePath, { recursive: true, force: true })
  })
  const f = await kelpieFixture(t)
  const externalOrgId = `uoa-org-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  await f.prisma.organization.update({ where: { id: f.org.id }, data: { externalOrgId } })
  await f.prisma.team.update({ where: { id: f.team.id }, data: { externalOrgId, externalTeamId } })
  const product = await f.prisma.integratedProduct.findUnique({ where: { slug: 'nessie' } })
  const createdProduct = !product
  if (!product) await f.prisma.integratedProduct.create({ data: { slug: 'nessie', name: 'Nessie',
    summary: 'Test product', category: 'development', authMode: 'uoa_sso', defaultInstallState: 'native' } })
  await f.prisma.productAccountLink.create({ data: { organizationId: f.org.id, userId: f.user.id,
    productSlug: 'nessie', uoaSub: f.owner.subject, uoaTokenVersion: 1, activeOrgId: externalOrgId,
    activeTeamId: externalTeamId, status: 'linked' } })
  const originalFetch = globalThis.fetch
  const envNames = ['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID',
    'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'UOA_BASE_URL'] as const
  const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]))
  const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  process.env.UOA_DOMAIN = 'nessie.test'
  process.env.UOA_CONFIG_URL = 'https://nessie.test/config'
  process.env.UOA_CONFIG_JWT_KID = 'kelpie-test'
  process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 = Buffer.from(
    keyPair.privateKey.export({ format: 'pem', type: 'pkcs8' }),
  ).toString('base64')
  process.env.UOA_CLIENT_SECRET = 'kelpie-focused-test-secret'
  process.env.UOA_BASE_URL = 'https://example.com'
  globalThis.fetch = async () => new Response(JSON.stringify({ org: { org_id: externalOrgId,
    org_role: 'member', teams: [externalTeamId], team_roles: { [externalTeamId]: 'member' } } }),
  { status: 200, headers: { 'content-type': 'application/json' } })
  const actorContext = { ...f.input.resumeState.actorContext,
    actionContext: { ...f.input.resumeState.actorContext.actionContext,
      uoaIdentity: { subject: f.owner.subject, organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 } } }
  const entitlement = await resolveLiveEntitlementDecision(f.prisma, {
    organizationId: f.org.id, userId: f.user.id, uoaIdentity: actorContext.actionContext.uoaIdentity,
  })
  assert.deepEqual(entitlement, { status: 'allowed', entitlements: {
    kind: 'uoa', organizationId: f.org.id, organizationRole: 'member',
    teamIds: [f.team.id], teamRoles: { [externalTeamId]: 'member' }, userId: f.user.id,
  } })
  t.after(async () => {
    globalThis.fetch = originalFetch
    for (const name of envNames) {
      if (originalEnv[name] === undefined) delete process.env[name]
      else process.env[name] = originalEnv[name]
    }
    if (createdProduct) await f.prisma.integratedProduct.delete({ where: { slug: 'nessie' } })
  })
  const connection = await claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, capabilities: ['browser.control.v1'],
  })
  const job = await createKelpieJob(f.prisma, f.ring, { ...f.input, deviceId: connection.deviceId,
    operation: 'control', tabId: 'tab-1', tabVersion: 'document-1', input: { request: {
      version: 1, method: 'tab.screenshot', tabId: 'tab-1', params: {},
    } } })
  const command = (await pollKelpieCommands(f.prisma, f.ring, connection))?.[0]
  assert.equal(command?.type, 'command')
  if (!command || command.type !== 'command') throw new Error('Screenshot command was not dispatched')
  await recordKelpieEvent(f.prisma, f.ring, connection, { type: 'event', generation: connection.generation,
    jobId: job.id, attemptId: command.attemptId!, seq: 2, state: 'completed', output: {
      response: { version: 1, ok: true, value: { type: 'image', mimeType: 'image/png', data: screenshot.toString('base64') } },
      tab: { tabId: 'tab-1', tabVersion: 'document-1' },
    } }, async () => undefined)

  const resumedRun = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'running', continuationOfRunId: f.run.id } })

  const scope = { owner: f.owner, teamId: f.team.id, jobId: job.id }
  const { readKelpieJob } = await import('@nessie/runtime/kelpie')
  const rawForPresentation = await readKelpieJob(f.prisma, f.ring, scope, { includeBrowserImage: true })
  assert.equal(((rawForPresentation.output?.response as { value: { data: string } }).value).data,
    screenshot.toString('base64'), 'only the worker-side presentation reader may open the encrypted raw receipt')
  const context = (runId: string) => ({
    prisma: f.prisma,
    agentId: f.agent.id,
    agentKind: 'shared' as const,
    actorContext,
    channel: { id: actorContext.tenant.channelId!, organizationId: f.org.id,
      owningTeamId: f.team.id },
    run: { id: runId, threadId: f.thread.id, messageId: f.run.messageId, interactive: true },
    toolCallId: randomUUID(),
    consumedSources: { add: () => undefined },
    atRestEncryptionKeyRing: f.ring,
    ledgerIdentity: null,
    realtimeTransport: {} as never,
  })
  const firstContext = context(resumedRun.id)
  const firstResult = await kelpieTool(KELPIE_JOB_TOOL_ID, { jobId: job.id, action: 'read' }, firstContext as never)
  assert.ok(firstResult && firstResult.success, firstResult?.output)
  assert.equal(firstResult.imageRefs?.length, 1, 'the real job handler returns a projected image reference')
  const storedRef = firstResult.imageRefs![0]!
  const attachment = await f.prisma.attachment.findUniqueOrThrow({ where: { id: storedRef.attachmentId } })
  assert.equal(await f.prisma.toolImageAttachmentRun.count({ where: { attachmentId: attachment.id,
    runId: resumedRun.id } }), 1, 'the first actual read grants its continuation run')
  const safeRead = await readKelpieJob(f.prisma, f.ring, scope)
  assert.deepEqual((safeRead.output?.response as { value: unknown }).value,
    { type: 'image', ...storedRef }, 'API-safe job output carries only the trusted stored reference')

  const message = buildToolImagesMessage([{ imageRefs: [storedRef], toolName: 'kelpie_browser' }])
  assert.ok(message)
  const reads: string[] = []
  const realFiles = fileServiceFor(f.prisma)
  const files = { openStream: async (id: string, organizationId: string) => {
    reads.push(id)
    return realFiles.openStream(id, organizationId)
  } }
  const source: ToolImageSource = { files, organizationId: f.org.id, prisma: f.prisma, runId: resumedRun.id }
  const rendered = await renderPromptImages([message as ProviderMessage], source, { supportsVision: true })
  assert.deepEqual(rendered[0]?.role === 'user' ? rendered[0].images : [], [{
    dataBase64: screenshot.toString('base64'), mime: 'image/png',
  }])
  assert.deepEqual(reads, [attachment.id])

  const resumedRunAgain = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'running', continuationOfRunId: resumedRun.id } })
  const repeatedResult = await kelpieTool(KELPIE_JOB_TOOL_ID, { jobId: job.id, action: 'read' },
    context(resumedRunAgain.id) as never)
  assert.ok(repeatedResult && repeatedResult.success)
  assert.deepEqual(repeatedResult.imageRefs, [storedRef], 'cached replay uses the trusted persisted mapping')
  assert.equal(await f.prisma.toolImageAttachmentRun.count({ where: { attachmentId: attachment.id,
    runId: resumedRunAgain.id } }), 1, 'a repeated authorized read grants the new continuation')
  const repeatedMessage = buildToolImagesMessage([{ imageRefs: repeatedResult.imageRefs, toolName: 'kelpie_browser' }])
  assert.ok(repeatedMessage)
  const repeatedRendered = await renderPromptImages([repeatedMessage], { ...source, runId: resumedRunAgain.id },
    { supportsVision: true })
  assert.equal(repeatedRendered[0]?.role === 'user' ? repeatedRendered[0].images.length : 0, 1)

  const unrelatedRun = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'running', continuationOfRunId: f.run.id } })
  const readsBeforeUnrelated = reads.length
  const denied = await renderPromptImages([message], { ...source, runId: unrelatedRun.id }, { supportsVision: true })
  assert.deepEqual(denied[0]?.role === 'user' ? denied[0].images : [], [])
  assert.equal(reads.length, readsBeforeUnrelated, 'another run cannot cause even an attempted file read')

  const forgedId = randomUUID()
  const forgedMessage = buildToolImagesMessage([{ imageRefs: [{ ...storedRef, attachmentId: forgedId }],
    toolName: 'kelpie_browser' }])
  assert.ok(forgedMessage)
  assert.equal(await trustedKelpieImageReference(f.prisma, job.id, { ...storedRef, attachmentId: forgedId }), null,
    'a native receipt cannot use an unrelated attachment id to create a continuation grant')
  const forgedJob = await createKelpieJob(f.prisma, f.ring, { ...f.input, deviceId: connection.deviceId,
    toolCallId: randomUUID(), operation: 'control', tabId: null, tabVersion: null, input: { request: {
      version: 1, method: 'tabs.list', params: {},
    } } })
  const forgedCommand = (await pollKelpieCommands(f.prisma, f.ring, connection))?.[0]
  assert.ok(forgedCommand?.type === 'command')
  await recordKelpieEvent(f.prisma, f.ring, connection, { type: 'event', generation: connection.generation,
    jobId: forgedJob.id, attemptId: forgedCommand.attemptId!, seq: 2, state: 'completed', output: {
      response: { version: 1, ok: true, value: { type: 'image', ...storedRef, attachmentId: forgedId } },
    } }, async () => undefined)
  const attachmentsBeforeForgedRead = await f.prisma.attachment.count({ where: { organizationId: f.org.id } })
  const forgedResult = await kelpieTool(KELPIE_JOB_TOOL_ID, { jobId: forgedJob.id, action: 'read' },
    context(resumedRunAgain.id) as never)
  assert.ok(forgedResult && forgedResult.success)
  assert.equal(forgedResult.imageRefs, undefined, 'an untrusted native image reference is never projected')
  assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), attachmentsBeforeForgedRead,
    'the hostile receipt cannot make the handler store or read arbitrary attachment bytes')
  const forged = await renderPromptImages([forgedMessage], source, { supportsVision: true })
  assert.deepEqual(forged[0]?.role === 'user' ? forged[0].images : [], [])
  assert.equal(reads.length, readsBeforeUnrelated,
    'a native-forged attachment id has no DB run grant and is never read')
  assert.equal(await f.prisma.toolImageAttachmentRun.count({ where: { attachmentId: forgedId } }), 0)
})
