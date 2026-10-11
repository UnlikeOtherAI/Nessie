import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { FileService, ProviderMessage } from '@nessie/runtime'
import { cacheKelpieImageReference, claimKelpieConnection, createKelpieJob, pollKelpieCommands,
  readKelpieJob, recordKelpieEvent, reserveKelpieImageAttachment, trustedKelpieImageReference } from '@nessie/runtime/kelpie'
import { kelpieFixture } from '../../packages/runtime/test/kelpie-fixture.js'
import { renderPromptImages, type ToolImageSource } from '../src/run/message-attachments.js'
import { linkExistingRunToolImageAttachment, reserveRunToolImageAttachment } from '../src/run/tool-image-attachments.js'
import { buildToolImagesMessage } from '../src/run/tool-images.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const screenshot = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02, 0x03])

dbTest('a Kelpie screenshot receipt resumes into a new run, reads through FileService, and stays run-scoped', async t => {
  const f = await kelpieFixture(t)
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

  const attachment = await f.prisma.attachment.create({ data: {
    organizationId: f.org.id, uploaderId: f.user.id, kind: 'image', mime: 'image/png',
    filename: 'browser-screenshot.png', sizeBytes: BigInt(screenshot.length), storageKey: `kelpie/${randomUUID()}`,
  } })
  const linkOriginalRun = reserveRunToolImageAttachment({ organizationId: f.org.id,
    runId: f.run.id, toolCallId: f.input.toolCallId })
  await f.prisma.$transaction(async tx => {
    await linkOriginalRun(tx, attachment.id)
    await reserveKelpieImageAttachment(tx, job.id, attachment.id, 'image/png')
  })
  const storedRef = await cacheKelpieImageReference(f.prisma, f.ring, job.id)
  const resumedRun = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'running', continuationOfRunId: f.run.id } })

  const scope = { owner: f.owner, teamId: f.team.id, jobId: job.id }
  const authorizedRead = await readKelpieJob(f.prisma, f.ring, scope)
  assert.equal(authorizedRead.threadId, f.thread.id)
  assert.deepEqual((authorizedRead.output?.response as { value: unknown }).value,
    { type: 'image', ...storedRef }, 'API-safe job output carries only the trusted stored reference')
  const rawForPresentation = await readKelpieJob(f.prisma, f.ring, scope, { includeBrowserImage: true })
  assert.equal(((rawForPresentation.output?.response as { value: { data: string } }).value).data,
    screenshot.toString('base64'), 'only the worker-side presentation reader may open the encrypted raw receipt')
  await f.prisma.$transaction(tx => linkExistingRunToolImageAttachment(tx, {
    attachmentId: storedRef.attachmentId, organizationId: f.org.id, runId: resumedRun.id,
    toolCallId: randomUUID(),
  }))

  const message = buildToolImagesMessage([{ imageRefs: [storedRef], toolName: 'kelpie_browser' }])
  assert.ok(message)
  const reads: string[] = []
  const files = { openStream: async (id: string) => {
    reads.push(id)
    return { attachment: { mime: 'image/png' }, stream: Readable.from([screenshot]) }
  } } as unknown as FileService
  const source: ToolImageSource = { files, organizationId: f.org.id, prisma: f.prisma, runId: resumedRun.id }
  const rendered = await renderPromptImages([message as ProviderMessage], source, { supportsVision: true })
  assert.deepEqual(rendered[0]?.role === 'user' ? rendered[0].images : [], [{
    dataBase64: screenshot.toString('base64'), mime: 'image/png',
  }])
  assert.deepEqual(reads, [attachment.id])

  const unrelatedRun = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'running', continuationOfRunId: f.run.id } })
  const denied = await renderPromptImages([message], { ...source, runId: unrelatedRun.id }, { supportsVision: true })
  assert.deepEqual(denied[0]?.role === 'user' ? denied[0].images : [], [])
  assert.deepEqual(reads, [attachment.id], 'another run cannot cause even an attempted file read')

  const forgedId = randomUUID()
  const forgedMessage = buildToolImagesMessage([{ imageRefs: [{ ...storedRef, attachmentId: forgedId }],
    toolName: 'kelpie_browser' }])
  assert.ok(forgedMessage)
  assert.equal(await trustedKelpieImageReference(f.prisma, job.id, { ...storedRef, attachmentId: forgedId }), null,
    'a native receipt cannot use an unrelated attachment id to create a continuation grant')
  const forged = await renderPromptImages([forgedMessage], source, { supportsVision: true })
  assert.deepEqual(forged[0]?.role === 'user' ? forged[0].images : [], [])
  assert.deepEqual(reads, [attachment.id], 'a native-forged attachment id has no DB run grant and is never read')
  assert.equal(await f.prisma.toolImageAttachmentRun.count({ where: { attachmentId: forgedId } }), 0)
})
