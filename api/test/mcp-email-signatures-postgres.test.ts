import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'
import { DEFAULT_SIGNATURE_DESIGN, type MailboxSignatureSettings } from '@nessie/schemas'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerAgentMailboxRoutes } from '../src/routes/agent-mailbox.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerEmailSignatureRoutes } from '../src/routes/email-signature.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { createAccountsHarness, type Person } from './accounts-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGPQiJ31X8Ii6j8ADyYDyATuBpsAAAAASUVORK5CYII='
const tool = (name: string) => 'nessie_clients_signature_' + name

databaseTest('paired programs manage email signatures through /mcp with the same authority as the admin', async (t) => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-mcp-signature-'))
  const fileService = createFileService({ prisma, maxUploadBytes: 5 * 1024 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  const h = await createAccountsHarness(prisma, (app, base) => {
    const deps: RouteDeps = { ...base, authSecret: 'signature-test-auth-secret', fileService, config: {
      mode: 'local', api: { mcpAliasOrigins: [], rateLimit: { publicRouteIp: { max: 60, windowMs: 60_000 } } },
      integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' }, storage: {},
    } as RouteDeps['config'] }
    registerGlobalAuthHook(app, {
      authenticateRequest: async () => true, config: deps.config, prisma, rateLimiter: createRateLimiter(prisma),
    })
    registerEmailSignatureRoutes(app, deps)
    registerAgentMailboxRoutes(app, deps)
    registerMcpEndpointRoutes(app, deps, undefined, createMcpClientsRuntime(deps, {
      meta: null, sms: null, stages: commsStagesReaderFor(deps),
    }))
  })
  const clients: Client[] = []
  const { organizationId, team: teamId, users } = h.ids
  t.after(async () => {
    try {
      await Promise.all(clients.map((client) => client.close()))
      await prisma.agentAccessCredential.deleteMany({ where: { organizationId } })
      await prisma.agentMailbox.deleteMany({ where: { organizationId } })
      await prisma.commsEndpoint.deleteMany({ where: { organizationId } })
      await h.close()
    } finally {
      await prisma.$disconnect()
      await rm(directory, { recursive: true, force: true })
    }
  })
  const adminPath = await h.app.listen({ host: '127.0.0.1', port: 0 })
  const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { projectId: true } })
  await prisma.teamMember.create({ data: { teamId, userId: users.admin } })
  await prisma.projectMember.createMany({
    data: [users.admin, users.member].map((userId) => ({ projectId, userId })),
  })
  const connect = async (person: Person, scopes: AgentAccessScope[]) => {
    const { token } = await mintAgentAccessCredential(prisma, {
      label: 'Signature test client', organizationId, projectId, teamId, scopes, userId: users[person],
    })
    const client = new Client({ name: 'signature-test', version: '1' })
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', adminPath), {
      requestInit: { headers: { Authorization: 'Bearer ' + token } },
    }))
    return async <T = unknown>(name: string, args: Record<string, unknown> = {}, expectedRefusal?: string) => {
      const result = await client.callTool({ name: tool(name), arguments: args })
      const content = (result.content as { text: string }[])[0]!.text
      assert.equal(Boolean(result.isError), Boolean(expectedRefusal), content)
      const payload = JSON.parse(content)
      if (expectedRefusal) assert.equal(payload.code ?? payload.scope, expectedRefusal, content)
      return payload as T
    }
  }
  const admin = await connect('admin', ['clients_read', 'clients_write'])
  const member = await connect('member', ['clients_read', 'clients_write'])
  const readOnly = await connect('admin', ['clients_read'])
  const writeOnly = await connect('admin', ['clients_write'])

  const readRoute = async (path: string) => {
    const reply = await h.app.inject({ method: 'GET', url: path })
    assert.equal(reply.statusCode, 200, reply.body)
    return reply.json().data
  }
  h.as('admin')
  await writeOnly('get', {}, 'clients_read')
  assert.deepEqual(await admin('get'), await readRoute('/api/v1/comms/email-signature'))
  assert.equal((await member<{ canManage: boolean }>('get')).canManage, false)

  const createField = { action: 'create', label: 'Office' }
  const field = await admin<{ id: string; key: string }>('field_write', createField)
  const fieldUpdate = { action: 'update', fieldId: field.id, label: 'Office number', position: 0 }
  const deleteField = { action: 'delete', fieldId: field.id }
  await admin('field_write', fieldUpdate)
  assert.equal((await readRoute('/api/v1/comms/email-signature')).fields.find(({ id }: { id: string }) => id === field.id).label,
    'Office number')
  const values = { [field.key]: 'Office A' }
  await admin('values_set', { values })
  assert.deepEqual(await admin('get', { mode: 'values' }), await readRoute('/api/v1/comms/email-signature/values/' + users.admin))
  const memberValues = { [field.key]: 'Office B' }
  await member('values_set', { values: memberValues })
  assert.deepEqual((await admin<{ values: object }>('get', { mode: 'values', userId: users.member })).values, memberValues)

  const picture = { filename: 'logo.png', mime: 'image/png', contentBase64: PNG }
  const { attachmentId } = await admin<{ attachmentId: string }>('picture_upload', picture)
  await admin('picture_upload', { ...picture, contentBase64: '%%%%' }, 'INVALID_BASE64')
  const template = { bodyMarkdown: '{FULL_NAME}\n{OFFICE}\n{EMAIL}', applyToAll: true, design: {
    ...DEFAULT_SIGNATURE_DESIGN, divider: true, accentColor: '#346580', layout: 'sideBySide',
    logo: { attachmentId, width: 100, link: null },
  } }
  await admin('template_set', { bodyMarkdown: '', applyToAll: false })
  await admin('template_set', template)
  assert.deepEqual((await readRoute('/api/v1/comms/email-signature')).template.design, template.design)
  assert.equal((await readRoute('/api/v1/comms/email-signature')).template.applyToAll, true)
  assert.equal((await readRoute('/api/v1/comms/email-signature')).images[0].attachmentId, attachmentId)

  const channel = await prisma.commsEndpoint.create({ data: {
    organizationId, teamId, provider: 'email', label: 'Support', address: 'support@example.test',
    externalAccountId: h.ids.mailboxShared, mailboxConnectionId: h.ids.mailboxShared,
  } })
  const foreignChannel = await prisma.commsEndpoint.create({ data: {
    organizationId, teamId: (await prisma.team.create({ data: { projectId, name: 'Other team' } })).id,
    provider: 'email', label: 'Hidden', address: 'hidden@example.test', externalAccountId: 'hidden',
  } })
  const mailbox = { kind: 'mailbox', id: h.ids.mailboxShared }
  const channelAddress = { kind: 'channel', id: channel.id }
  const accountPath = '/api/v1/identity/accounts/mailbox:' + h.ids.mailboxShared + '/signature'
  const get = (target: { kind: string; id: string }) =>
    admin<{ settings: MailboxSignatureSettings; html: string | null }>('get', { mode: 'address', address: target })
  const initial = await get(channelAddress)
  assert.deepEqual(initial.settings, await readRoute(accountPath))
  assert.equal(initial.settings.source, 'company')
  assert.match(initial.html!, /Office A/)
  assert.match(initial.html!, /support@example\.test/)
  assert.match(initial.html!, /\/api\/email-signature\/images\//)
  await admin('address_set', { ...channelAddress, enabled: false })
  assert.equal((await readRoute(accountPath)).enabled, false)
  assert.equal((await get(mailbox)).html, null)
  await admin('address_set', { ...mailbox, enabled: null })
  assert.equal((await readRoute(accountPath)).source, 'company')
  assert.equal((await get(channelAddress)).html, initial.html)
  const google = { kind: 'comms', id: h.ids.comms }
  await member('get', { mode: 'address', address: google }, 'ACCOUNT_NOT_FOUND')
  await member('address_set', { ...google, enabled: false }, 'ACCOUNT_NOT_FOUND')
  const privateMailbox = { kind: 'mailbox', id: h.ids.mailboxPersonal }
  await member('get', { mode: 'address', address: privateMailbox }, 'ACCOUNT_NOT_FOUND')
  await member('address_set', { ...privateMailbox, enabled: false }, 'ACCOUNT_NOT_FOUND')
  h.as('member')
  assert.equal((await readRoute('/api/v1/identity/accounts/comms:' + h.ids.comms + '/signature')).enabled, true)
  h.as('admin')

  const address = 'scout-' + h.ids.agentShared + '@example.test'
  await prisma.agentMailbox.create({ data: {
    organizationId, teamId, agentId: h.ids.agentShared, channelId: h.ids.channel, address,
  } })
  const hosted = { kind: 'agent', id: h.ids.agentShared }
  const hostedPath = '/api/v1/comms/agents/' + h.ids.agentShared + '/mailbox'
  assert.match((await get(hosted)).html!, /Scout/)
  await admin('address_set', { ...hosted, enabled: false })
  assert.equal((await readRoute(hostedPath)).signature.enabled, false)
  assert.equal((await get(hosted)).html, null)
  await admin('address_set', { ...hosted, enabled: null })
  assert.equal((await readRoute(hostedPath)).signature.source, 'company')

  await member('template_set', template, 'FORBIDDEN')
  await member('field_write', createField, 'FORBIDDEN')
  await member('field_write', fieldUpdate, 'FORBIDDEN')
  await member('field_write', deleteField, 'FORBIDDEN')
  await member('picture_upload', picture, 'FORBIDDEN')
  await member('get', { mode: 'values', userId: users.admin }, 'USER_NOT_FOUND')
  await member('values_set', { userId: users.admin, values }, 'USER_NOT_FOUND')
  await member('address_set', { ...channelAddress, enabled: false }, 'ACCOUNT_NOT_MANAGEABLE')
  await prisma.commsEndpoint.update({ where: { id: channel.id }, data: { grantRequired: true } })
  await member('get', { mode: 'address', address: mailbox })
  await member('get', { mode: 'address', address: channelAddress }, 'ACCOUNT_NOT_FOUND')
  await admin('get', { mode: 'address', address: { kind: 'channel', id: foreignChannel.id } }, 'ACCOUNT_NOT_FOUND')
  await admin('get', { mode: 'address', address: { kind: 'agent', id: h.ids.agentOthers } }, 'NOT_FOUND')
  await readOnly('address_set', { ...mailbox, enabled: false }, 'clients_write')
  await admin('field_write', deleteField)
  assert.deepEqual((await readRoute('/api/v1/comms/email-signature/values/' + users.admin)).values, {})
  assert.doesNotMatch((await get(mailbox)).html!, /Office A/)
})
