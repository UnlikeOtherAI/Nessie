import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { PrismaClient } from '@prisma/client'
import { createFileService, getStorage } from '@nessie/runtime'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { createAccountsHarness } from './accounts-harness.js'

test('MCP stages a 2.3 MB file once, checks the digest and denies revoked tickets', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const prisma = new PrismaClient()
  const directory = await mkdtemp(join(tmpdir(), 'nessie-mail-'))
  const fileService = createFileService({ prisma, maxUploadBytes: 25 * 1024 * 1024,
    storage: getStorage({ provider: 'filesystem', localPath: directory }) })
  const h = await createAccountsHarness(prisma, (app, base) => {
    const deps: RouteDeps = { ...base, authSecret: 'mail-test-auth-secret', fileService, config: {
      mode: 'local', api: { mcpAliasOrigins: [], rateLimit: { publicRouteIp: { max: 60, windowMs: 60_000 } } },
      integrations: { deepCrmMcpUrl: 'https://deepcrm.example.test/mcp' }, storage: {},
    } as RouteDeps['config'] }
    registerGlobalAuthHook(app, {
      authenticateRequest: async () => true, config: deps.config, prisma, rateLimiter: createRateLimiter(prisma),
    })
    registerMcpEndpointRoutes(app, deps)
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
  await prisma.teamMember.create({ data: { teamId, userId } })
  await prisma.projectMember.create({ data: { projectId, userId } })
  const { token, credential } = await mintAgentAccessCredential(prisma, {
    label: 'Mail upload test', organizationId, projectId, teamId, scopes: ['mail_write'], userId,
  })
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  }))
  const upload = async (args: Record<string, unknown>) => {
    const result = await client.callTool({ name: 'nessie_tool_run_write',
      arguments: { name: 'nessie_mail_file_upload', arguments: args } })
    assert.equal(result.isError, false)
    return JSON.parse((result.content as { text: string }[])[0]!.text)
  }
  const body = Buffer.alloc(2_300_000)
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
  const revoked = await upload(details)
  await prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { revokedAt: new Date() } })
  assert.equal((await put(revoked.headers)).status, 403)
})
