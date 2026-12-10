import assert from 'node:assert/strict'
import { channel } from 'node:diagnostics_channel'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { organisationChatJson } from '../../api/src/services/organisation-model-call.ts'
import { createModelClient } from '../../packages/runtime/src/model.ts'

test('normal and utility inference use the loopback sink and refuse default or remote destinations', async t => {
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const refusals = channel('nessie.test.loopback.refused')
  const blocked = []
  const observe = event => blocked.push(event.transport)
  refusals.subscribe(observe)
  t.after(() => refusals.unsubscribe(observe))

  const paths = []
  const server = createServer((req, res) => {
    paths.push(req.url)
    req.resume()
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({
      id: 'fixture', model: 'fixture',
      choices: [{ message: { role: 'assistant', content: '{"fixture":"accepted"}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections(); server.close() })

  const messages = [{ role: 'user', content: 'Synthetic transport calibration' }]
  const config = { provider: 'openai', apiKey: 'synthetic-fixture', modelName: 'fixture' }
  const normal = async config => {
    const client = createModelClient(config)
    try {
      return await client.chatJson(messages)
    } finally {
      client.close()
    }
  }
  const utility = config => organisationChatJson({
    config, messages, model: 'fixture', provider: 'openai', effort: 'medium',
    teamId: 'synthetic-team', attribution: { organizationId: 'synthetic-org' },
    systemComponent: 'permission-transport-calibration', ledgerIdentity: null,
    // Exercise the normal model transport while keeping usage accounting inside this test.
    createClient: (config, options) => createModelClient(config, { ...options, recordUsage: async () => {} }),
  })
  const local = { ...config, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' }
  for (const request of [normal, utility]) {
    const before = paths.length
    assert.deepEqual(await request(local), { fixture: 'accepted' })
    assert.deepEqual(paths.slice(before), ['/v1/chat/completions'])
    for (const destination of [config, { ...config, baseUrl: 'https://external.invalid/v1' }]) {
      const beforeRefusal = blocked.length
      await assert.rejects(request(destination))
      assert.ok(blocked.length > beforeRefusal, 'the transport must observe a pre-socket refusal')
      assert.equal(paths.length, before + 1)
    }
  }
})
