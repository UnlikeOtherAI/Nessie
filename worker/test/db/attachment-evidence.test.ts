import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { PrismaClient } from '@prisma/client'
import type { CdpClient } from '@nessie/browser-cloud'
import type { GmailMessageDetail } from '@nessie/comms-google'
import { canAccessAttachment } from '@nessie/dashboard'
import { globalAgentHomeKey } from '@nessie/schemas'
import { AGENT_DESIGNER_BLUEPRINT, ensureGlobalAgentBootstrap } from '@nessie/team-admin'

import { downloadFromBrowser } from '../../src/run/browser-cloud/download.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runAttachmentReadTool, runAttachmentUploadTool } from '../../src/run/pa-tools/attachments.js'
import { runGmailAttachmentSaveTool } from '../../src/run/pa-tools/gmail-organise-tools.js'
import { runGoogleDriveFileSaveTool } from '../../src/run/pa-tools/google-drive-tools.js'
import { runSendMessageTool } from '../../src/run/pa-tools/message-delivery.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { buildPdf } from '../pdf-fixture.js'
import { deleteThreadQueueJobs, runDatabaseTest } from './support.js'
import { seedGrantedGmailMailbox } from './support/gmail-mailbox-fixture.js'

/**
 * Evidence a run brings in, against real rows and the real FileService
 * (docs/plans/2026-10-05-finance-agent/xero-evidence-and-cfo.md, cases E1–E4):
 * a mail attachment saved as a file, a browser download, and what
 * `attachment_read` gives back — and to whom.
 *
 * The run is a global, system-managed agent's run in its per-person home: it
 * acts for that person through `effectiveUserId` and carries no
 * `principalUserId`, which is exactly the run a download used to leave
 * without an owner.
 */

// Bytes land on a throwaway local store; `fileServiceFor` reads its config per call.
const STORAGE_PATH = join(tmpdir(), `nessie-attachment-evidence-${randomUUID()}`)
process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
process.env.NESSIE_STORAGE_LOCAL_PATH = STORAGE_PATH

const MAX_SAVED_BYTES = 25 * 1024 * 1024

type Seed = {
  agentId: string
  homeId: string
  homeThreadId: string
  organizationId: string
  otherId: string
  personId: string
  projectId: string
  roomId: string
  roomThreadId: string
  runId: string
  teamId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `attachment-evidence-${suffix}` } })
  const [person, other] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Person', email: `evidence-person-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Owner', email: `evidence-owner-${suffix}@example.test` } }),
  ])
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: organization.id, role: 'member', userId: person.id },
      // Somebody else is an owner: even owning the organisation reads nobody's pending upload.
      { organizationId: organization.id, role: 'owner', userId: other.id },
    ],
  })
  const project = await prisma.project.create({ data: { name: `evidence-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `evidence-team-${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({
    data: [{ teamId: team.id, userId: person.id }, { teamId: team.id, userId: other.id }],
  })
  const home = await ensureGlobalAgentBootstrap(prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT,
    organizationId: organization.id,
    teamId: team.id,
    userId: person.id,
  })
  const run = await prisma.run.create({ data: { agentId: home.agentId, status: 'running', threadId: home.threadId } })
  const room = await prisma.channel.create({
    data: {
      label: 'purchases',
      members: { create: [{ userId: person.id }, { userId: other.id }] },
      organizationId: organization.id,
      projectId: project.id,
      slug: `evidence-purchases-${suffix}`,
      teamId: team.id,
      visibility: 'public',
    },
  })
  const roomThread = await prisma.thread.create({ data: { channelId: room.id, title: 'general' } })
  return {
    agentId: home.agentId,
    homeId: home.channelId,
    homeThreadId: home.threadId,
    organizationId: organization.id,
    otherId: other.id,
    personId: person.id,
    projectId: project.id,
    roomId: room.id,
    roomThreadId: roomThread.id,
    runId: run.id,
    teamId: team.id,
  }
}

const cleanup = async (prisma: PrismaClient, s: Seed): Promise<void> => {
  await deleteThreadQueueJobs(prisma, s.homeThreadId)
  await deleteThreadQueueJobs(prisma, s.roomThreadId)
  await prisma.storageUsageEvent.deleteMany({ where: { organizationId: s.organizationId } })
  await prisma.attachment.deleteMany({ where: { organizationId: s.organizationId } })
  await prisma.project.updateMany({ where: { organizationId: s.organizationId }, data: { teamId: null } })
  await prisma.organization.deleteMany({ where: { id: s.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [s.personId, s.otherId] } } })
}

/**
 * A tool context. `userId` is the person the run acts for, as the message
 * route stamps it on a delegated system DM; `null` is a run nobody is behind.
 */
const toolContext = (
  prisma: PrismaClient,
  s: Seed,
  input: { userId: string | null; where: 'home' | 'room' },
): BuiltinToolRuntimeContext => {
  const consumedSources = createConsumedSourceSink()
  const home = input.where === 'home'
  const channelId = home ? s.homeId : s.roomId
  const threadId = home ? s.homeThreadId : s.roomThreadId
  const runContext: RunContext = {
    agent: {
      agentKind: 'shared',
      effort: 'medium',
      executionMode: 'inference',
      id: s.agentId,
      model: null,
      name: 'Agent Designer',
      parentAgentId: null,
      provider: null,
      systemManaged: true,
      systemPrompt: null,
    },
    boundAgentIds: [s.agentId],
    channel: {
      dmKey: home
        ? globalAgentHomeKey({
          organizationId: s.organizationId,
          slug: AGENT_DESIGNER_BLUEPRINT.slug,
          teamId: s.teamId,
          userId: s.personId,
        })
        : null,
      id: channelId,
      organizationId: s.organizationId,
      projectId: s.projectId,
      systemChannelType: home ? 'system_agent' : null,
      teamId: s.teamId,
    },
    consumedSources,
    run: { createdAt: new Date(), id: s.runId, replyPlacement: null, threadId },
    task: { id: randomUUID() },
  }
  return {
    actorContext: {
      actionContext: {
        ...(input.userId ? { effectiveUserId: input.userId } : {}),
        requestId: randomUUID(),
      },
      actor: input.userId
        ? { actorId: input.userId, actorType: 'user', roles: ['member'] }
        : { actorId: s.agentId, actorType: 'agent', roles: ['system'] },
      tenant: { organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId },
    },
    agentId: s.agentId,
    agentKind: 'shared',
    channel: {
      id: channelId,
      organizationId: s.organizationId,
      owningTeamId: s.teamId,
      systemChannelType: home ? 'system_agent' : null,
    },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: {
      id: s.runId,
      interactive: input.userId !== null,
      messageId: randomUUID(),
      originatingUserId: input.userId,
      threadId,
    },
    runContext,
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

const withSeed = (name: string, body: (prisma: PrismaClient, s: Seed) => Promise<void>): void => {
  runDatabaseTest(name, async (t) => {
    const prisma = new PrismaClient()
    const s = await seed(prisma)
    t.after(async () => {
      await cleanup(prisma, s)
      await prisma.$disconnect()
      await rm(STORAGE_PATH, { force: true, recursive: true })
    })
    await body(prisma, s)
  })
}

const gmailMessage = (attachments: GmailMessageDetail['attachments']): GmailMessageDetail => ({
  attachments,
  body: 'Thank you for your order.',
  cc: [],
  from: 'orders@shop.example',
  messageId: 'gmail-message-1',
  receivedAt: '2026-09-30T08:00:00.000Z',
  subject: 'Your receipt INV-1042',
  threadId: 'gmail-thread-1',
  to: ['person@example.test'],
})

const mailboxOf = async (prisma: PrismaClient, s: Seed) => {
  const account = await seedGrantedGmailMailbox(prisma, {
    agentId: s.agentId, organizationId: s.organizationId, ownerUserId: s.personId, teamId: s.teamId,
  })
  return async (_context: unknown, capabilityId: string, userId: string) => {
    assert.equal(capabilityId, 'gmail.read')
    assert.equal(userId, account.ownerUserId)
    return { ...account, credential: { accessToken: 'access-token' } } as never
  }
}

const savedId = (output: string): string => {
  const pattern = '\\nattachment id=([0-9a-f-]{36}) — read it with attachment_read, '
    + 'or send it with send_message attachmentIds\\.$'
  const match = new RegExp(pattern).exec(output)
  assert.ok(match, output)
  return match[1]!
}

withSeed('E1: a PDF receipt saved from the mailbox is its owner\'s file and reads back as text', async (prisma, s) => {
  const receipt = buildPdf(['Receipt INV-1042 from Example Shop', 'Total GBP 42.00 including VAT GBP 7.00'])
  const save = toolContext(prisma, s, { userId: s.personId, where: 'home' })
  const asked: Array<number | undefined> = []

  const saved = await runGmailAttachmentSaveTool(save, { attachmentId: 'att-1', messageId: 'gmail-message-1' }, {
    credentialFor: await mailboxOf(prisma, s),
    getGmailAttachment: async (_fetch, token, input) => {
      assert.equal(token, 'access-token')
      assert.equal(input.attachmentId, 'att-1')
      asked.push(input.maxBytes)
      return receipt
    },
    getGmailMessage: async (_fetch, _token, messageId) => {
      assert.equal(messageId, 'gmail-message-1')
      return gmailMessage([{
        attachmentId: 'att-1', filename: 'receipt-INV-1042.pdf', mimeType: 'application/pdf', sizeBytes: receipt.length,
      }])
    },
  })

  assert.match(saved.outputPreview, new RegExp(
    `^Saved receipt-INV-1042\\.pdf \\(application/pdf, ${receipt.length} bytes\\) from the mailbox\\.\\n`,
  ))
  const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: savedId(saved.outputPreview) } })
  assert.equal(stored.uploaderId, s.personId, 'the mailbox owner owns the saved file')
  assert.equal(stored.messageId, null)
  assert.equal(stored.filename, 'receipt-INV-1042.pdf')
  assert.equal(stored.mime, 'application/pdf')
  assert.equal(Number(stored.sizeBytes), receipt.length)
  assert.deepEqual(asked, [MAX_SAVED_BYTES])
  // Saving is a read of the mailbox: its owner's scope is on the run.
  assert.deepEqual(save.consumedSources?.list(), [{ scopeId: s.personId, scopeType: 'user' }])

  const read = toolContext(prisma, s, { userId: s.personId, where: 'home' })
  const readBack = await runAttachmentReadTool(read, { id: stored.id })
  assert.match(readBack.outputPreview,
    /\ncontent \(pages 1–2 of 2\):\n--- page 1 ---\nReceipt INV-1042 from Example Shop\n/)
  assert.match(readBack.outputPreview, /\n--- page 2 ---\nTotal GBP 42\.00 including VAT GBP 7\.00$/)
  // A read of the person's own file carries the person.
  assert.deepEqual(read.consumedSources?.list(), [{ scopeId: s.personId, scopeType: 'user' }])
})

withSeed('E1: a PDF saved from Google Drive is its owner\'s file and reads back through attachment_read', async (prisma, s) => {
  const contract = buildPdf(['Supply contract 2027', 'Signed by both parties'])
  const save = toolContext(prisma, s, { userId: s.personId, where: 'home' })
  const requested: string[] = []

  const saved = await runGoogleDriveFileSaveTool(save, { file: 'https://drive.google.com/file/d/1DriveFileContract/view' }, {
    credentialFor: async (_context, capabilityId, userId) => {
      assert.equal(capabilityId, 'drive.read')
      assert.equal(userId, s.personId)
      return { credential: { accessToken: 'access-token' }, ownerUserId: s.personId } as never
    },
    // Drive's documented answers: the file's details, then its bytes.
    fetchImpl: async (url) => {
      requested.push(new URL(url).searchParams.get('alt') ?? 'details')
      if (new URL(url).searchParams.get('alt') === 'media') {
        return { ok: true, status: 200, json: async () => ({}), text: async () => contract.toString('latin1'),
          body: { getReader: () => {
            let sent = false
            return {
              read: async () => {
                if (sent) return { done: true }
                sent = true
                return { done: false, value: new Uint8Array(contract) }
              },
            }
          } } }
      }
      const details = { capabilities: { canDownload: true }, id: '1DriveFileContract', mimeType: 'application/pdf',
        name: 'Supply contract.pdf', size: String(contract.length) }
      return { ok: true, status: 200, json: async () => details, text: async () => JSON.stringify(details) }
    },
  })

  assert.deepEqual(requested, ['details', 'media'])
  const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: savedId(saved.outputPreview) } })
  assert.equal(stored.uploaderId, s.personId, 'the Drive owner owns the saved file')
  assert.equal(stored.filename, 'Supply contract.pdf')
  assert.equal(stored.mime, 'application/pdf')
  assert.deepEqual(save.consumedSources?.list(), [{ scopeId: s.personId, scopeType: 'user' }])
  const readBack = await runAttachmentReadTool(toolContext(prisma, s, { userId: s.personId, where: 'home' }), { id: stored.id })
  assert.match(readBack.outputPreview, /--- page 1 ---\nSupply contract 2027\n/)
})

withSeed('E1: an attachment id Gmail has since re-minted is still saved under the listed name', async (prisma, s) => {
  const receipt = buildPdf(['Receipt INV-2001'])
  const save = toolContext(prisma, s, { userId: s.personId, where: 'home' })

  const saved = await runGmailAttachmentSaveTool(save, { attachmentId: 'att-read-earlier', messageId: 'gmail-message-1' }, {
    credentialFor: await mailboxOf(prisma, s),
    getGmailAttachment: async (_fetch, _token, input) => {
      assert.equal(input.attachmentId, 'att-read-earlier', 'the id the model holds still fetches the bytes')
      return receipt
    },
    getGmailMessage: async () => gmailMessage([
      { attachmentId: 'att-logo', filename: 'logo.png', mimeType: 'image/png', sizeBytes: 9_999 },
      { attachmentId: 'att-listed-now', filename: 'INV-2001.pdf', mimeType: 'application/pdf', sizeBytes: receipt.length },
    ]),
  })

  const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: savedId(saved.outputPreview) } })
  assert.equal(stored.filename, 'INV-2001.pdf')
  assert.equal(stored.mime, 'application/pdf')
  assert.equal(stored.uploaderId, s.personId)
})

const fakeBrowser = (body: Buffer, headers: { disposition: string; mime: string }): CdpClient => ({
  call: async (method: string, params?: Record<string, unknown>) => {
    if (method === 'DOM.describeNode') return { node: { attributes: ['href', '/orders/1042/invoice'] } }
    const expression = String(params?.expression ?? '')
    if (expression.startsWith('new URL(')) return { result: { value: 'https://shop.example/orders/1042/invoice' } }
    return { result: { value: { base64: body.toString('base64'), ...headers } } }
  },
}) as unknown as CdpClient

withSeed('E2: a global agent\'s download is readable by its run and its person, and nobody else', async (prisma, s) => {
  const invoice = Buffer.from('order,total\n1042,42.00\n')
  const run = toolContext(prisma, s, { userId: s.personId, where: 'home' })

  const downloaded = await downloadFromBrowser(
    fakeBrowser(invoice, { disposition: 'attachment; filename="invoice-1042.csv"', mime: 'text/csv; charset=utf-8' }),
    run,
    { gate: null, nodeId: 7 },
  )
  assert.equal(downloaded.success, true, downloaded.output)
  assert.match(downloaded.output, /^Downloaded invoice-1042\.csv \(text\/csv, 23 bytes\)\.\n/)
  const id = savedId(downloaded.output)
  const stored = await prisma.attachment.findUniqueOrThrow({ where: { id } })
  assert.equal(stored.uploaderId, s.personId, 'the run acts for the person, so the download is theirs')

  // The run that downloaded it reads it back.
  const read = await runAttachmentReadTool(run, { id })
  assert.match(read.outputPreview, /\ncontent:\norder,total\n1042,42\.00\n$/)
  assert.deepEqual(run.consumedSources?.list(), [{ scopeId: s.personId, scopeType: 'user' }])

  // The person reads it through the predicate the API's download route asks.
  const viewer = { organizationId: s.organizationId, teamId: s.teamId }
  assert.equal(await canAccessAttachment(prisma, stored, { ...viewer, userId: s.personId }), true)
  // Nobody else does — not even an owner of the organisation, by the route or by a run.
  assert.equal(await canAccessAttachment(prisma, stored, { ...viewer, userId: s.otherId }), false)
  const otherRun = toolContext(prisma, s, { userId: s.otherId, where: 'room' })
  await assert.rejects(runAttachmentReadTool(otherRun, { id }), /^Error: Attachment not found\.$/)
  assert.deepEqual(otherRun.consumedSources?.list(), [])

  // And the same run can send it: send_message links only the acting person's own uploads.
  await runSendMessageTool(run, { attachmentIds: [id], channelId: s.roomId, content: 'The invoice for order 1042.' })
  const linked = await prisma.attachment.findUniqueOrThrow({ where: { id }, select: { messageId: true } })
  assert.ok(linked.messageId, 'the download is linked to the posted message')
})

withSeed('E2: a run nobody is behind keeps an ownerless download, and says nothing can use it', async (prisma, s) => {
  const unattended = toolContext(prisma, s, { userId: null, where: 'room' })
  const downloaded = await downloadFromBrowser(
    fakeBrowser(Buffer.from('report'), { disposition: 'attachment; filename="report.txt"', mime: 'text/plain' }),
    unattended,
    { gate: null, nodeId: 3 },
  )
  assert.equal(downloaded.success, true, downloaded.output)
  const pattern = '\\nattachment id=([0-9a-f-]{36}) — this run acts for nobody, '
    + 'so the file has no owner: it cannot be read'
  const match = new RegExp(pattern).exec(downloaded.output)
  assert.ok(match, downloaded.output)
  const stored = await prisma.attachment.findUniqueOrThrow({ where: { id: match[1]! } })
  assert.equal(stored.uploaderId, null)
  await assert.rejects(runAttachmentReadTool(unattended, { id: stored.id }), /^Error: Attachment not found\.$/)
})

const uploadAs = async (context: BuiltinToolRuntimeContext, filename: string, mime: string, body: Buffer) => {
  const uploaded = await runAttachmentUploadTool(context, { contentBase64: body.toString('base64'), filename, mime })
  const match = /^Uploaded attachment id=([0-9a-f-]{36})\n/.exec(uploaded.outputPreview)
  assert.ok(match, uploaded.outputPreview)
  return match[1]!
}

withSeed('large pasted text reads on demand in bounded ranges under the ordinary file ACL', async (prisma, s) => {
  const person = toolContext(prisma, s, { userId: s.personId, where: 'home' })
  const source = 'const answer = 42;\n'.repeat(4_000)
  const id = await uploadAs(person, 'pasted-text.txt', 'text/plain', Buffer.from(source))
  assert.ok(Buffer.byteLength(source) > 64 * 1_024)
  const first = await runAttachmentReadTool(person, { id })
  assert.match(first.outputPreview, /more available; continue with offset=8000/)
  assert.ok(first.outputPreview.endsWith(source.slice(0, 8_000)))
  assert.ok(first.outputPreview.length < 9_000)
  const second = await runAttachmentReadTool(person, { id, offset: 8_000, limit: 100 })
  assert.ok(second.outputPreview.endsWith(source.slice(8_000, 8_100)))
  assert.match(second.outputPreview, /continue with offset=8100/)
  assert.deepEqual(person.consumedSources?.list(), [{ scopeId: s.personId, scopeType: 'user' }])
  const other = toolContext(prisma, s, { userId: s.otherId, where: 'room' })
  await assert.rejects(runAttachmentReadTool(other, { id, offset: 8_000 }), /^Error: Attachment not found\.$/)
  assert.deepEqual(other.consumedSources?.list(), [])

  // Browsers may type source files generically; reuse Knowledge's existing filename classification.
  const codeId = await uploadAs(person, 'source.ts', 'application/octet-stream', Buffer.from('export const n = 42'))
  const code = await runAttachmentReadTool(person, { id: codeId })
  assert.match(code.outputPreview, /\ncontent:\nexport const n = 42$/)
})

withSeed('E3: a 60-page PDF reads 40 pages and says so; a scan says it has no text layer', async (prisma, s) => {
  const person = toolContext(prisma, s, { userId: s.personId, where: 'home' })
  const long = buildPdf(Array.from({ length: 60 }, (_, index) => `Statement line ${index + 1}`))
  const longId = await uploadAs(person, 'statement.pdf', 'application/pdf', long)
  const longRead = await runAttachmentReadTool(person, { id: longId })
  assert.match(longRead.outputPreview, /\ncontent \(showing pages 1–40 of 60 — only the first 40 pages are read\):\n/)
  assert.match(longRead.outputPreview, /\n--- page 40 ---\nStatement line 40$/)
  assert.doesNotMatch(longRead.outputPreview, /--- page 41 ---/)

  // Named as a PDF but typed generically, as a shop's download often is: the
  // same classification Knowledge uses still reads it as one.
  const scan = buildPdf([null, null])
  const scanId = await uploadAs(person, 'scanned-receipt.pdf', 'application/octet-stream', scan)
  const scanRead = await runAttachmentReadTool(person, { id: scanId })
  assert.match(scanRead.outputPreview, /\ncontent=\(no text layer: its 2 pages hold no text — this PDF is a scan/)
})

withSeed('E4: another person\'s stored file is refused, and nothing of it reaches the run', async (prisma, s) => {
  const person = toolContext(prisma, s, { userId: s.personId, where: 'home' })
  const id = await uploadAs(person, 'bank-details.txt', 'text/plain', Buffer.from('sort code 00-00-00'))
  // The person reads their own file…
  const own = await runAttachmentReadTool(person, { id })
  assert.match(own.outputPreview, /\ncontent:\nsort code 00-00-00$/)

  // …and a run acting for somebody else, an owner of the organisation, does not.
  const other = toolContext(prisma, s, { userId: s.otherId, where: 'room' })
  await assert.rejects(runAttachmentReadTool(other, { id }), /^Error: Attachment not found\.$/)
  assert.deepEqual(other.consumedSources?.list(), [])
  // Nor does a run that acts for nobody, outside a message in its own room.
  const unattended = toolContext(prisma, s, { userId: null, where: 'room' })
  await assert.rejects(runAttachmentReadTool(unattended, { id }), /^Error: Attachment not found\.$/)
})
