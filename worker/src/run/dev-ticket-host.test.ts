import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { claimBranch, shutdownWriter } from './dev-ticket-host.js'
import { digest } from './dev-ticket-workspace.js'
import type { TicketWriter } from './dev-ticket-writer.js'

test('the original host controls admission, lookup and shutdown independently of the T3 sign-in', async t => {
  const previous = process.env.NESSIE_TICKET_HOST_SOCKET
  const path = '/tmp/nessie-writer-' + randomUUID() + '.sock'
  const writer = {
    id: randomUUID(), requestKey: randomUUID(), branch: 'nessie/ticket/work', organizationId: randomUUID(),
    projectId: randomUUID(), teamId: randomUUID(), workId: randomUUID(), taskId: randomUUID(),
    machineId: randomUUID(), generation: 1, assignmentRevision: 1, sessionId: null, pendingTurn: null,
    intent: { policy: 'policy', instanceId: randomUUID(), environmentId: randomUUID(), t3ProjectId: 'app',
      repository: { repositoryId: '100' }, sealedStart: 'never include a prompt or secret' },
  } as unknown as TicketWriter
  let active = false
  let fenced = false
  let wrongBinding = false
  const server = createServer(socket => {
    socket.setEncoding('utf8')
    let json = ''
    socket.on('data', chunk => {
      json += chunk
      if (!json.endsWith('\n')) return
      assert.doesNotMatch(json, /sealedStart|never include/)
      const request = JSON.parse(json)
      assert.equal(request.clientRequestId, writer.id)
      assert.equal(request.requestKey, writer.requestKey)
      assert.equal(request.machineId, writer.machineId)
      const binding = wrongBinding ? digest({ ...request, machineId: randomUUID() }) : digest(request)
      const respond = (result: object) => socket.end(JSON.stringify({ binding, result }) + '\n')
      if (request.action === 'claim') {
        if (!fenced) active = true
        respond({ isolated: true, exclusive: active, branchOnly: true })
      } else if (request.action === 'lookup') {
        respond({ threadId: active ? 'original' : null })
      } else {
        assert.equal(request.action, 'fence')
        assert.equal(request.threadId, 'original')
        active = false
        fenced = true
        respond({ threadId: request.threadId, stopped: true, noWork: false, replayBlocked: true,
          writesRevoked: true, queueDisabled: true })
      }
    })
  })
  server.listen(path)
  await once(server, 'listening')
  t.after(() => {
    if (previous == null) delete process.env.NESSIE_TICKET_HOST_SOCKET
    else process.env.NESSIE_TICKET_HOST_SOCKET = previous
    server.close()
  })
  delete process.env.NESSIE_TICKET_HOST_SOCKET
  await assert.rejects(claimBranch(writer), /not confirmed/)
  process.env.NESSIE_TICKET_HOST_SOCKET = path
  await claimBranch(writer)
  assert.ok(active)
  wrongBinding = true
  await assert.rejects(shutdownWriter(writer), /not confirmed/)
  assert.ok(active)
  wrongBinding = false
  assert.equal((await shutdownWriter(writer)).threadId, 'original')
  assert.ok(!active && fenced)
  await assert.rejects(claimBranch(writer), /not confirmed/)
})
