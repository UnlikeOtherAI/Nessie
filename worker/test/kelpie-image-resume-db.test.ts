import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import type { ProviderMessage } from '@nessie/runtime'
import { KELPIE_BROWSERS_TOOL_ID, KELPIE_BROWSER_TOOL_ID, KELPIE_JOB_TOOL_ID } from '@nessie/runtime'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'
import { claimKelpieConnection, completeKelpiePresentation, createKelpieJob, pendingKelpiePresentations, pollKelpieCommands,
  recordKelpieEvent, trustedKelpieImageReference } from '@nessie/runtime/kelpie'
import { resolveLiveEntitlementDecision } from '../../packages/runtime/src/uoa-live-entitlements.js'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { renderPromptImages, type ToolImageSource } from '../src/run/message-attachments.js'
import { buildToolImagesMessage } from '../src/run/tool-images.js'
import { kelpieTool } from '../src/run/kelpie-tools.js'
import { cloudBrowserTool } from '../src/run/browser-cloud/browser-tools.js'
import { fileServiceFor } from '../src/run/file-service.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const screenshot = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03])

/** A UOA-linked person with a live Kelpie browser.control.v1 connection and real file storage. */
const linkedKelpie = async (t: TestContext) => {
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
  const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const accessDeps = {
    settings: { authBaseUrl: 'https://uoa.example.test', clientSecret: 'test-secret',
      configUrl: 'https://nessie.example.test/config', kid: 'kelpie-test',
      privateKeyPem: keyPair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      sourceDomain: 'nessie.example.test' },
    fetchImpl: (async () => new Response(JSON.stringify({ org: { org_id: externalOrgId,
      org_role: 'member', teams: [externalTeamId], team_roles: { [externalTeamId]: 'member' } } }),
    { status: 200, headers: { 'content-type': 'application/json' } })) as never,
    resolveHost: async () => ['8.8.8.8'],
  }
  const actorContext = { ...f.input.resumeState.actorContext,
    actionContext: { ...f.input.resumeState.actorContext.actionContext,
      uoaIdentity: { subject: f.owner.subject, organizationId: externalOrgId,
        teamId: externalTeamId, tokenVersion: 1 } } }
  const entitlement = await resolveLiveEntitlementDecision(f.prisma, {
    organizationId: f.org.id, userId: f.user.id, uoaIdentity: actorContext.actionContext.uoaIdentity,
  }, accessDeps)
  assert.deepEqual(entitlement, { status: 'allowed', entitlements: {
    kind: 'uoa', organizationId: f.org.id, organizationRole: 'member',
    teamIds: [f.team.id], teamRoles: { [externalTeamId]: 'member' }, userId: f.user.id,
  } })
  t.after(async () => {
    if (createdProduct) await f.prisma.integratedProduct.delete({ where: { slug: 'nessie' } })
  })
  const connection = await claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, capabilities: ['browser.control.v1'],
  })
  const context = (runId: string) => ({
    prisma: f.prisma,
    kelpieAccessDeps: accessDeps,
    agentId: f.agent.id,
    agentKind: 'shared' as const,
    actorContext,
    channel: { id: actorContext.tenant.channelId!, organizationId: f.org.id,
      owningTeamId: f.team.id },
    run: { id: runId, threadId: f.thread.id, messageId: f.input.resumeState.messageId, interactive: true },
    toolCallId: randomUUID(),
    consumedSources: { add: () => undefined },
    atRestEncryptionKeyRing: f.ring,
    ledgerIdentity: null,
    realtimeTransport: {} as never,
  })
  return { f, connection, context }
}

dbTest('the sending app is the default for browser control even when another computer is ready', async t => {
  const { f, connection, context } = await linkedKelpie(t)
  const installationId = randomUUID()
  const local = await claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, installationId, label: 'Sending desktop', capabilities: ['browser.control.v1', 'browser.present.v1'],
  })
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Open my browser.', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP,
      nativeBrowserClientId: randomUUID(), nativeBrowserInstallationId: installationId.toUpperCase() } } })
  const caller = context(f.run.id)
  const request = { ...caller, run: { ...caller.run, messageId: message.id } }
  const cloud = await cloudBrowserTool('browser_open', { url: 'https://example.org' }, request as never)
  assert.equal(cloud?.success, false)
  assert.match(cloud?.output ?? '', /kelpie_browsers/)
  const hosted = await cloudBrowserTool('browser_open', { requestedCloud: true, url: 'https://example.org' }, request as never)
  assert.ok(hosted)
  assert.doesNotMatch(hosted.output, /kelpie_browsers/)
  const inventory = await kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'list' }, request as never)
  assert.ok(inventory?.success, inventory?.output)
  assert.equal(JSON.parse(inventory.output).devices[0].id, local.deviceId)
  const control = await kelpieTool(KELPIE_BROWSER_TOOL_ID, {
    request: { version: 1, method: 'tabs.list', params: {} }, wait: false,
  }, request as never)
  assert.ok(control?.success, control?.output)
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, connection), [])
  assert.ok((await pollKelpieCommands(f.prisma, f.ring, local))?.some(frame =>
    frame.type === 'command' && frame.operation === 'control'))
})

dbTest('a web message automatically wakes the signed-in home desktop before spending on cloud', async t => {
  const { f, connection, context } = await linkedKelpie(t)
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Otevři prosím prohlížeč.', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } } })
  const caller = context(f.run.id)
  const request = { ...caller, run: { ...caller.run, messageId: message.id } }
  const empty = await kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'open' }, request as never)
  assert.ok(empty?.success, empty?.output)
  assert.equal(JSON.parse(empty.output).target, 'cloud')
  const home = await claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, installationId: randomUUID(), label: 'Home PC', lifecycle: 'standby',
    capabilities: ['browser.control.v1', 'browser.present.v1'],
  })
  const cloud = await cloudBrowserTool('browser_open', { url: 'https://example.org' }, request as never)
  assert.match(cloud?.output ?? '', /kelpie_browsers/)
  const opened = await kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'open' }, request as never)
  assert.ok(opened?.success, opened?.output)
  assert.equal(JSON.parse(opened.output).deviceId, home.deviceId)
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, connection), [])
  assert.ok((await pollKelpieCommands(f.prisma, f.ring, home))?.some(frame =>
    frame.type === 'command' && frame.operation === 'present'))
})

dbTest('a phone presentation reserves one durable ToolCall for an opaque provider reference and its replay', async t => {
  const { f, connection, context } = await linkedKelpie(t)
  const clientId = randomUUID()
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Show the page', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP, nativeBrowserClientId: clientId } } })
  const caller = context(f.run.id)
  const scope = { owner: f.owner, requesterUserId: f.user.id, organizationId: f.org.id, teamId: f.team.id,
    threadId: f.thread.id, clientId }
  let published = 0
  const request = { ...caller, run: { ...caller.run, messageId: message.id }, toolCallId: 'call_opaque-provider-reference',
    realtimeTransport: { publishWs: async () => {
      published++
      const [pending] = await pendingKelpiePresentations(f.prisma, scope)
      assert.ok(pending)
      assert.ok(await completeKelpiePresentation(f.prisma, scope, pending.id, f.hello.installationId))
    } } }
  const open = () => kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'open' }, request as never)
  const first = await open()
  assert.ok(first?.success, first?.output)
  assert.equal(JSON.parse(first.output).deviceId, connection.deviceId)
  assert.ok(first.toolCallRecordId)
  const again = await open()
  assert.ok(again?.success, again?.output)
  assert.equal(again.toolCallRecordId, first.toolCallRecordId)
  assert.equal(published, 1)
  assert.equal(await f.prisma.toolCall.count({ where: { runId: f.run.id, toolName: 'kelpie_browsers' } }), 1)
})

dbTest('a failed foreground presentation lets a fresh open use the home desktop', async t => {
  const { f, context } = await linkedKelpie(t)
  const home = await claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, installationId: randomUUID(), capabilities: ['browser.control.v1', 'browser.present.v1'],
  })
  const clientId = randomUUID()
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Open a page', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP, nativeBrowserClientId: clientId } } })
  const scope = { owner: f.owner, requesterUserId: f.user.id, organizationId: f.org.id, teamId: f.team.id,
    threadId: f.thread.id, clientId }
  const caller = context(f.run.id)
  const request = { ...caller, run: { ...caller.run, messageId: message.id },
    realtimeTransport: { publishWs: async () => {
      const [pending] = await pendingKelpiePresentations(f.prisma, scope)
      assert.ok(pending)
      assert.ok(await completeKelpiePresentation(f.prisma, scope, pending.id, null))
    } } }
  const open = () => kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'open' }, { ...request, toolCallId: randomUUID() } as never)
  const failed = await open()
  assert.equal(failed?.success, false)
  assert.ok(failed.toolCallRecordId)
  const next = await open()
  assert.ok(next?.success, next?.output)
  assert.equal(JSON.parse(next.output).deviceId, home.deviceId)
})

dbTest('secondary research can only observe its own newly created tab and never takes over the task', async t => {
  const { f, context } = await linkedKelpie(t)
  const desktop = (label: string) => claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, installationId: randomUUID(), label, capabilities: ['browser.control.v1', 'browser.present.v1'],
  })
  const primary = await desktop('Primary')
  const second = await desktop('Research')
  const control = (args: Record<string, unknown>) =>
    kelpieTool(KELPIE_BROWSER_TOOL_ID, { ...args, wait: false }, context(f.run.id) as never)
  const first = await control({ deviceId: primary.deviceId, request: { version: 1, method: 'tabs.list', params: {} } })
  assert.ok(first?.success, first?.output)
  const target = { deviceId: second.deviceId, independent: true }
  const create = await control({ ...target, request: {
    version: 1, method: 'tabs.new', params: { url: 'https://example.org' },
  } })
  assert.ok(create?.success, create?.output)
  const command = (await pollKelpieCommands(f.prisma, f.ring, second))?.[0]
  assert.ok(command?.type === 'command')
  const tab = { tabId: 'research', tabVersion: 'doc-1' }
  await recordKelpieEvent(f.prisma, f.ring, second, { type: 'event', generation: second.generation,
    jobId: command.jobId, attemptId: command.attemptId, seq: 2, state: 'completed',
    output: { response: { version: 1, ok: true, value: { id: tab.tabId } }, tab } }, async () => undefined)
  const observe = { ...target, ...tab, researchJobId: command.jobId,
    request: { version: 1, method: 'tab.snapshot', tabId: tab.tabId, params: {} } }
  assert.equal((await control({ ...observe, tabVersion: 'later' }))?.success, false)
  assert.equal((await control({ ...observe, request: { ...observe.request, method: 'tabs.close' } }))?.success, false)
  const snapshot = await control(observe)
  assert.ok(snapshot?.success, snapshot?.output)
  const list = await kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'list' }, context(f.run.id) as never)
  assert.ok(list?.success, list?.output)
  assert.equal(JSON.parse(list.output).preferredDeviceId, primary.deviceId)
})

dbTest('a person in one app can explicitly open another standby desktop using the captured account proof', async t => {
  const { f, connection, context } = await linkedKelpie(t)
  const home = await claimKelpieConnection(f.prisma, f.owner, {
    ...f.hello, installationId: randomUUID(), platform: 'windows', label: 'Home PC', lifecycle: 'standby',
    capabilities: ['browser.control.v1', 'browser.present.v1'],
  })
  const caller = context(f.run.id)
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id,
    role: 'user', content: 'Open the browser on Home PC.', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP,
      nativeBrowserClientId: randomUUID(), nativeBrowserInstallationId: f.hello.installationId } } })
  const credentialId = randomUUID()
  const actorContext = { ...caller.actorContext, actionContext: { ...caller.actorContext.actionContext,
    uoaIdentity: { ...caller.actorContext.actionContext.uoaIdentity, assuranceCredentialId: credentialId } } }
  let checks = 0
  const request = {
    ...caller, run: { ...caller.run, messageId: message.id }, actorContext,
    uoaAssuranceResolver: async (scope: { assuranceCredentialId?: string }) => {
      assert.equal(scope.assuranceCredentialId, credentialId)
      checks++
      return 'fixture-person-assurance'
    },
  }
  const listed = await kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'list' }, request as never)
  assert.ok(listed?.success, listed?.output)
  assert.ok(JSON.parse(listed.output).devices.some((item: { id: string; status: string }) =>
    item.id === home.deviceId && item.status === 'standby'))
  const opened = await kelpieTool(KELPIE_BROWSERS_TOOL_ID, { action: 'open', deviceId: home.deviceId }, request as never)
  assert.ok(opened?.success, opened?.output)
  assert.equal(JSON.parse(opened.output).deviceId, home.deviceId)
  assert.equal(JSON.parse(opened.output).deviceLabel, 'Home PC')
  assert.ok(checks >= 2)
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, connection), [])
  const commands = await pollKelpieCommands(f.prisma, f.ring, home)
  assert.ok(commands?.some(item => item.type === 'command' && item.operation === 'present'))
})

dbTest('a Kelpie screenshot receipt resumes into a new run, reads through FileService, and stays run-scoped', async t => {
  const { f, connection, context } = await linkedKelpie(t)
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
  assert.deepEqual(denied[0]?.role === 'user' ? (denied[0].images ?? []) : [], [])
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
  assert.deepEqual(forged[0]?.role === 'user' ? (forged[0].images ?? []) : [], [])
  assert.equal(reads.length, readsBeforeUnrelated,
    'a native-forged attachment id has no DB run grant and is never read')
  assert.equal(await f.prisma.toolImageAttachmentRun.count({ where: { attachmentId: forgedId } }), 0)
})

dbTest('kelpie_browser takes a canonical JPEG tab.screenshot into FileService and reports oversized results as failures',
  async t => {
    const { f, connection, context } = await linkedKelpie(t)
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9])
    const requestScreenshot = async () => {
      const queued = await kelpieTool(KELPIE_BROWSER_TOOL_ID, { deviceId: connection.deviceId, tabId: 'tab-1', tabVersion: 'document-1',
        wait: false, request: { version: 1, method: 'tab.screenshot', tabId: 'tab-1',
          params: { format: 'jpeg', quality: 70 } } }, context(f.run.id) as never)
      assert.ok(queued && queued.success, queued?.output)
      assert.equal(queued.imageRefs, undefined)
      const jobId = String((JSON.parse(queued.output) as { id: string }).id)
      const command = (await pollKelpieCommands(f.prisma, f.ring, connection))?.[0]
      if (!command || command.type !== 'command') throw new Error('Screenshot command was not dispatched')
      assert.equal(command.jobId, jobId)
      assert.equal(command.operation, 'control')
      assert.deepEqual(command.input, { request: { version: 1, method: 'tab.screenshot', tabId: 'tab-1',
        params: { format: 'jpeg', quality: 70 } } })
      return { jobId, attemptId: command.attemptId! }
    }
    const finish = (sent: { jobId: string; attemptId: string },
      result: { state: 'completed' | 'failed'; output?: Record<string, unknown>; error?: string }) =>
      recordKelpieEvent(f.prisma, f.ring, connection, { type: 'event', generation: connection.generation,
        jobId: sent.jobId, attemptId: sent.attemptId, seq: 2, ...result }, async () => undefined)
    const readJob = (jobId: string) => kelpieTool(KELPIE_JOB_TOOL_ID, { jobId, action: 'read' },
      context(f.run.id) as never)

    const captured = await requestScreenshot()
    await finish(captured, { state: 'completed', output: {
      response: { version: 1, ok: true, value: { type: 'image', mimeType: 'image/jpeg', data: jpeg.toString('base64') } },
      tab: { tabId: 'tab-1', tabVersion: 'document-1' },
    } })
    const presented = await readJob(captured.jobId)
    assert.ok(presented && presented.success, presented?.output)
    assert.equal(presented.imageRefs?.length, 1)
    const ref = presented.imageRefs![0]!
    assert.deepEqual({ mimeType: ref.mimeType, byteLength: ref.byteLength }, { mimeType: 'image/jpeg', byteLength: jpeg.length })
    assert.doesNotMatch(presented.output, new RegExp(jpeg.toString('base64').replace(/[+/=]/gu, '\\$&'), 'u'),
      'the model text carries the image reference, never its bytes')
    assert.match(presented.output, new RegExp(ref.attachmentId, 'u'))
    const attachment = await f.prisma.attachment.findUniqueOrThrow({ where: { id: ref.attachmentId } })
    assert.equal(attachment.mime, 'image/jpeg')
    const message = buildToolImagesMessage([{ imageRefs: [ref], toolName: 'kelpie_browser' }])
    assert.ok(message)
    const rendered = await renderPromptImages([message as ProviderMessage], { files: fileServiceFor(f.prisma),
      organizationId: f.org.id, prisma: f.prisma, runId: f.run.id }, { supportsVision: true })
    assert.deepEqual(rendered[0]?.role === 'user' ? rendered[0].images : [], [{
      dataBase64: jpeg.toString('base64'), mime: 'image/jpeg',
    }])

    const attachmentsBeforeFailures = await f.prisma.attachment.count({ where: { organizationId: f.org.id } })
    const resultTooLarge = 'RESULT_TOO_LARGE: the device result exceeded 768 KiB and was discarded; '
      + 'observe the page before continuing.'
    const failures: Array<{ result: Parameters<typeof finish>[1]; expected: RegExp }> = [
      { result: { state: 'failed', error: resultTooLarge }, expected: /RESULT_TOO_LARGE/u },
      { result: { state: 'failed', error: 'SCREENSHOT_TOO_LARGE' }, expected: /SCREENSHOT_TOO_LARGE/u },
      { result: { state: 'failed', output: { response: { version: 1, ok: false, error: {
        code: 'SCREENSHOT_TOO_LARGE', message: 'The screenshot exceeded the result budget.', mayHaveCompleted: false,
      } } } }, expected: /SCREENSHOT_TOO_LARGE/u },
    ]
    for (const failure of failures) {
      const sent = await requestScreenshot()
      await finish(sent, failure.result)
      const reported = await readJob(sent.jobId)
      assert.ok(reported && reported.success, reported?.output)
      assert.equal(reported.imageRefs, undefined)
      const job = JSON.parse(reported.output) as { state: string }
      assert.equal(job.state, 'failed')
      assert.match(reported.output, failure.expected)
    }
    assert.equal(await f.prisma.attachment.count({ where: { organizationId: f.org.id } }), attachmentsBeforeFailures,
      'a failed capture stores nothing')
  })
