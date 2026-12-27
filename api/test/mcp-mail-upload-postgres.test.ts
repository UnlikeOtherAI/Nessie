import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, sealSecret } from '@nessie/comms-connect'
import type { ConnectedMailDeps } from '@nessie/team-admin'
import type { McpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { createFileService, getStorage } from '@nessie/runtime'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { seedDefaultPolicies } from '../src/services/policy-seed.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { createAccountsHarness } from './accounts-harness.js'

test('MCP stages files for Mail, Clients and Documents and enforces channel and destination access', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-mail-'))
  const fileService = createFileService({ prisma, maxUploadBytes: 25 * 1024 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  const delivered: Parameters<NonNullable<ConnectedMailDeps['sendMailbox']>>[1][] = []
  const sendMailbox: NonNullable<ConnectedMailDeps['sendMailbox']> = async (_endpoint, mail) => { delivered.push(mail) }
  const h = await createAccountsHarness(prisma, (app, base) => {
    const deps: RouteDeps = { ...base, encryptionKeyRing: 'mail-test-local-storage-key', authSecret: 'mail-test-auth-secret', fileService, config: {
      mode: 'local', api: { mcpAliasOrigins: [], rateLimit: { publicRouteIp: { max: 60, windowMs: 60_000 } } },
      integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' }, storage: {},
    } as RouteDeps['config'] }
    registerGlobalAuthHook(app, {
      authenticateRequest: async () => true, config: deps.config, prisma, rateLimiter: createRateLimiter(prisma),
    })
    registerMcpEndpointRoutes(app, deps, undefined, {
      send: { fileService, encryptionSecret: deps.encryptionKeyRing, threadTokenSecret: deps.authSecret },
      outbox: { sendMailbox },
    } as McpClientsRuntime)
  })
  const { organizationId, team: teamId, users } = h.ids
  const client = new Client({ name: 'mail-upload-test', version: '1' })
  t.after(async () => {
    try {
      await client.close()
      await prisma.agentAccessCredential.deleteMany({ where: { organizationId } })
      await h.close()
    } finally {
      await prisma.$disconnect()
      await rm(directory, { recursive: true, force: true })
    }
  })
  const origin = await h.app.listen({ host: '127.0.0.1', port: 0 })
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
  const userId = users.admin
  await seedDefaultPolicies(prisma, organizationId, userId)
  await prisma.teamMember.create({ data: { teamId, userId } })
  await prisma.projectMember.create({ data: { projectId, userId } })
  const { token, credential } = await mintAgentAccessCredential(prisma, {
    label: 'Mail upload test', organizationId, projectId, teamId, scopes: ['mail_read', 'mail_write', 'mail_send',
      'clients_send', 'clients_write', 'clients_read', 'documents_read', 'documents_write'], userId,
  })
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  }))
  const call = async (name: string, args: Record<string, unknown>, refusal = false) => {
    const result = await client.callTool({ name: 'nessie_tool_run_write',
      arguments: { name, arguments: args } })
    const data = JSON.parse((result.content as { text: string }[])[0]!.text)
    assert.equal(Boolean(result.isError), refusal, data.code ?? name)
    return data
  }
  const upload = (args: Record<string, unknown>) => call('nessie_mail_file_upload', args)
  const body = Buffer.alloc(2_427_184)
  body.write('%PDF-1.7')
  const details = { filename: 'report.pdf', contentType: 'application/pdf', sizeBytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex') }
  const ticket = await upload(details)
  assert.equal(ticket.uploadUrl, origin + '/mcp/mail/uploads')
  const put = (headers: Record<string, string>) => fetch(ticket.uploadUrl, { method: 'PUT', headers, body })
  const response = await put(ticket.headers)
  assert.equal(response.status, 201)
  const { attachmentId } = await response.json() as { attachmentId: string }
  assert.equal((await put(ticket.headers)).status, 409)
  const staged = await upload({ attachmentId })
  assert.equal(staged.sizeBytes, body.length)
  assert.equal(staged.contentType, details.contentType)
  assert.equal(staged.filename, details.filename)
  const opened = await fileService.openStream(attachmentId, organizationId)
  assert.ok(opened)
  const hash = createHash('sha256')
  for await (const chunk of opened.stream) hash.update(chunk)
  assert.equal(hash.digest('hex'), details.sha256)
  assert.equal((await put((await upload({ ...details, sha256: '0'.repeat(64) })).headers)).status, 422)
  const small = await upload({ filename: 'note.txt', contentBase64: 'YWJj', contentType: 'text/plain' })
  assert.equal(small.sizeBytes, 3)
  const connection = await prisma.mailboxConnection.update({
    where: { id: h.ids.mailboxShared }, data: { status: 'active' },
  })
  const { id: mailboxId } = await prisma.agentAccessCredentialMailbox.create({ data: {
    credentialId: credential.id, teamId, source: 'mailbox', mailboxConnectionId: connection.id,
    sourceRevision: connection.ownershipRevision,
  } })
  const draft = await call('nessie_mail_draft_write', { mailboxId, action: 'create' }, true)
  assert.match(draft.error, /nessie_mail_send/)
  // No dispatcher runs in this fixture. The only SMTP action is held and then undone.
  const sent = await call('nessie_mail_send', {
    mailboxId, to: ['recipient@example.test'], subject: 'Report', body: 'Attached.',
    includeSignature: false, attachmentIds: [attachmentId],
  })
  assert.equal(sent.status, 'held')
  const held = await prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: sent.actionId } })
  assert.ok(held.heldCiphertext && held.heldCiphertext.length > body.length)
  await call('nessie_mail_send_undo', { mailboxId, actionId: sent.actionId })
  const undone = await prisma.mailboxSendAction.findUniqueOrThrow({ where: { id: sent.actionId } })
  assert.equal(undone.state, 'cancelled')
  assert.equal(undone.heldCiphertext, null)
  const endpoint = await prisma.commsEndpoint.create({ data: {
    organizationId, teamId, provider: 'email', mailboxConnectionId: connection.id,
    label: 'Clients', address: 'team@example.test', externalAccountId: connection.id, status: 'read_only',
    monitorUserId: userId, syncHealthCode: 'monitor_needs_reauthorization',
  } })
  const compose = {
    mailboxId, to: ['recipient@example.test'], subject: 'Report', body: 'Attached.',
    includeSignature: false, attachmentIds: [attachmentId],
  }
  const denied = await call('nessie_mail_send', compose, true)
  assert.equal(denied.code, 'CLIENTS_CHANNEL_READ_ONLY')
  assert.match(denied.error, /monitor_set/)
  assert.match(denied.error, /nessie_clients_channel_email_activate/)
  assert.equal(await prisma.mailboxSendAction.count({ where: { organizationId } }), 1)
  await prisma.commsEndpoint.update({ where: { id: endpoint.id }, data: { status: 'active' } })
  assert.equal((await call('nessie_mail_send', compose, true)).code, 'CLIENTS_CHANNEL_UNHEALTHY')
  await prisma.commsEndpoint.update({ where: { id: endpoint.id }, data: { syncHealthCode: 'healthy' } })
  assert.equal((await call('nessie_mail_send', compose, true)).code, 'CLIENTS_SEND_DENIED')
  assert.equal(delivered.length, 0)
  await prisma.commsEndpointGrant.create({ data: {
    endpointId: endpoint.id, userId, grantedByUserId: userId, role: 'manager',
  } })
  await prisma.mailboxConnectionCredential.create({ data: { connectionId: connection.id,
    secretCiphertext: sealSecret('mail-test-local-storage-key', 'fixture-only', AT_REST_SECRET_PURPOSE.mailboxCredential),
  } })
  await prisma.agentAccessCredential.update({ where: { id: credential.id },
    data: { scopes: credential.scopes.filter(scope => scope !== 'clients_send') } })
  assert.equal((await call('nessie_mail_send', compose, true)).code, 'CLIENTS_SEND_REQUIRED')
  await prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { scopes: credential.scopes } })
  assert.equal(delivered.length, 0)
  const accepted = await call('nessie_mail_send', compose)
  assert.equal(accepted.dispatchedVia, 'clients')
  assert.equal(accepted.status, 'sent')
  assert.equal((await call('nessie_mail_send', compose)).messageId, accepted.messageId)
  const changed = await call('nessie_mail_send', { ...compose, body: 'Different.' }, true)
  assert.equal(changed.code, 'SEND_KEY_REUSED')
  assert.equal(delivered.length, 1)
  const pdf = delivered[0]!.attachments?.find(part => part.filename === details.filename)
  assert.equal(pdf?.contentType, details.contentType)
  assert.ok(pdf && Buffer.from(pdf.content).equals(body))
  const where = { clientRequestId: accepted.idempotencyKey }
  assert.equal(await prisma.mailboxSendAction.count({ where: { ...where, connectionId: connection.id } }), 1)
  assert.equal(await prisma.commsMessage.count({ where }), 1)

  const file = { filename: details.filename, mime: details.contentType, sizeBytes: body.length, sha256: details.sha256 }
  const mixed = await call('nessie_clients_file_upload', { ...file, contentBase64: 'YWJj' }, true)
  assert.equal(mixed.code, 'VALIDATION_ERROR')
  const clients = await call('nessie_clients_file_upload', file)
  const uploaded = await put(clients.headers)
  assert.equal(uploaded.status, 201)
  assert.ok((await uploaded.json() as { attachmentId: string }).attachmentId)
  assert.equal((await put(clients.headers)).status, 409)
  const space = await prisma.knowledgeSpace.create({ data: {
    organizationId, projectId, teamId, name: 'Files', visibility: 'organization', createdBy: userId,
  } })
  const document = () => call('nessie_doc_file_create', { ...file, spaceId: space.id })
  const saved = await put((await document()).headers)
  const receipt = await saved.json() as { pageId: string; code?: string }
  assert.equal(saved.status, 201, receipt.code)
  assert.ok(receipt.pageId)
  const pending = await document()
  await prisma.knowledgeSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } })
  assert.equal((await put(pending.headers)).status, 422)
  const clientsPending = await call('nessie_clients_file_upload', file)
  await prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { scopes: ['mail_write', 'mail_read'] } })
  assert.equal((await put(clientsPending.headers)).status, 403)
  const revoked = await upload(details)
  await prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { revokedAt: new Date() } })
  assert.equal((await put(revoked.headers)).status, 403)
})
