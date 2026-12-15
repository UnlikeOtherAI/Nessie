import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createBrowserbaseClient } from '../src/browserbase-client.js'
import { parseBrowserbaseReceipt } from '../src/browserbase-receipt.js'

const project = randomUUID(),
  dispatch = randomUUID(),
  session = randomUUID()
const receipt = {
  id: session,
  projectId: project,
  status: 'COMPLETED',
  proxyBytes: 0,
  startedAt: '2026-11-15T10:00:00.000Z',
  endedAt: '2026-11-15T10:00:01.000Z',
  userMetadata: { nessieBrowserId: dispatch },
}

test('provider usage retains exact evidence and strips browser capabilities', () => {
  const parsed = parseBrowserbaseReceipt({
    ...receipt,
    connectUrl: 'wss://secret.browserbase.com/private',
    unrelated: 'private page data',
  })
  assert.deepEqual(parsed, {
    id: session,
    projectId: project,
    dispatchId: dispatch,
    status: 'COMPLETED',
    terminal: true,
    proxyBytes: 0,
    startedAt: receipt.startedAt,
    endedAt: receipt.endedAt,
  })
  assert.equal(parseBrowserbaseReceipt({ ...receipt, status: 'RUNNING', endedAt: undefined }).terminal, false)
  assert.equal(parseBrowserbaseReceipt({ ...receipt, status: 'RUNNING', endedAt: undefined }).endedAt, null)
})

test('invalid usage cannot turn into a zero charge', () => {
  for (const patch of [
    { proxyBytes: undefined },
    { proxyBytes: -1 },
    { proxyBytes: 1.1 },
    { endedAt: 'not-a-date' },
    { endedAt: '2026-11-15T09:59:59.000Z' },
    { projectId: undefined },
  ]) {
    assert.throws(() => parseBrowserbaseReceipt({ ...receipt, ...patch }), /incomplete session usage/)
  }
})

test('key verification reads the exact project without a paid session', async () => {
  const requests: string[] = []
  const client = createBrowserbaseClient(
    { apiKey: 'synthetic', projectId: project },
    {
      fetchImpl: async (url, init) => {
        requests.push(`${init?.method} ${url}`)
        return new Response(JSON.stringify({ id: project }))
      },
    },
  )
  await client.verifyProject()
  assert.deepEqual(requests, [`GET https://api.browserbase.com/v1/projects/${project}`])
})

test('create records a recovery identity, disables ancillary fees and carries the provider timeout', async () => {
  let body: Record<string, unknown> | undefined
  const client = createBrowserbaseClient(
    { apiKey: 'synthetic', projectId: project },
    {
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body))
        return new Response(
          JSON.stringify({
            id: session,
            connectUrl: 'wss://connect.browserbase.com/synthetic',
            status: 'RUNNING',
          }),
        )
      },
    },
  )
  await client.createSession({ timeoutSeconds: 71, dispatchId: dispatch })
  assert.equal(body?.timeout, 71)
  assert.equal(body?.proxies, false)
  assert.deepEqual(body?.userMetadata, { nessieBrowserId: dispatch })
  assert.deepEqual(body?.browserSettings, { recordSession: false, logSession: false, solveCaptchas: false })
})

test('only definite HTTP create rejections permit cancellation proof', async () => {
  for (const status of [400, 401, 403, 404, 422, 429, 500, 503]) {
    const client = createBrowserbaseClient(
      { apiKey: 'synthetic', projectId: project },
      {
        fetchImpl: async () => new Response('{}', { status }),
      },
    )
    await assert.rejects(
      client.createSession({ timeoutSeconds: 60, dispatchId: dispatch }),
      (error: Error & { providerCreateRejected?: boolean }) => error.providerCreateRejected === status < 500,
    )
  }
  const uncertain = createBrowserbaseClient(
    { apiKey: 'synthetic', projectId: project },
    {
      fetchImpl: async () => {
        throw new Error('lost response containing a synthetic secret')
      },
    },
  )
  await assert.rejects(
    uncertain.createSession({ timeoutSeconds: 60 }),
    (error: Error & { providerCreateRejected?: boolean }) =>
      !error.providerCreateRejected && !error.message.includes('secret'),
  )
})

test('metadata recovery accepts running sessions and rejects receipts for another dispatch or project', async () => {
  let rows = [{ ...receipt, status: 'RUNNING', endedAt: undefined }]
  const client = createBrowserbaseClient(
    { apiKey: 'synthetic', projectId: project },
    {
      fetchImpl: async (url) => {
        assert.equal(
          new URL(String(url)).searchParams.get('q'),
          `user_metadata['nessieBrowserId']:'${dispatch}'`,
        )
        return new Response(JSON.stringify(rows))
      },
    },
  )
  assert.equal((await client.findByDispatch(dispatch))[0]?.id, session)
  rows = [{ ...rows[0]!, projectId: randomUUID() }]
  await assert.rejects(client.findByDispatch(dispatch), /unrelated session usage/)
})

test('real captured Browserbase lookup and terminal receipt pass the production client', async () => {
  const captured = JSON.parse(readFileSync(new URL('./fixtures/browserbase-billing-2026-11-15.json', import.meta.url), 'utf8'))
  const actual = captured.receipt as typeof receipt
  const client = createBrowserbaseClient({ apiKey: 'synthetic', projectId: actual.projectId }, {
    fetchImpl: async url => {
      const target = new URL(String(url))
      if (target.pathname === '/v1/sessions') {
        assert.equal(target.searchParams.get('q'), `user_metadata['nessieBrowserId']:'${actual.userMetadata.nessieBrowserId}'`)
        return Response.json(captured.lookup)
      }
      assert.equal(target.pathname, `/v1/sessions/${actual.id}`)
      return Response.json(actual)
    },
  })
  const found = await client.findByDispatch(actual.userMetadata.nessieBrowserId)
  assert.equal(found.length, 1)
  assert.equal(found[0]?.id, actual.id)
  assert.equal(found[0]?.endedAt, null)
  const result = await client.receipt(actual.id)
  assert.equal(result.terminal, true)
  assert.equal(result.proxyBytes, 0)
  assert.equal(result.dispatchId, actual.userMetadata.nessieBrowserId)
  assert.equal(Date.parse(result.endedAt!) - Date.parse(result.startedAt!), 3213)
})

test('live billing contract: one bounded session is recoverable by metadata and returns terminal usage', {
  skip: process.env.NESSIE_BROWSERBASE_BILLING_PROOF !== '1', timeout: 120_000,
}, async () => {
  const apiKey = process.env.BROWSERBASE_API_KEY, projectId = process.env.BROWSERBASE_PROJECT_ID
  assert.ok(apiKey && projectId, 'Protected Browserbase key and project are required for this paid opt-in probe.')
  const client = createBrowserbaseClient({ apiKey, projectId }), dispatchId = randomUUID()
  let sessionId: string | undefined
  try {
    sessionId = (await client.createSession({ timeoutSeconds: 60, dispatchId })).id
    const found = await client.findByDispatch(dispatchId)
    assert.equal(found.length, 1)
    assert.equal(found[0]?.id, sessionId)
    await client.endSession(sessionId)
    const result = await client.receipt(sessionId)
    assert.equal(result.terminal, true)
    assert.equal(result.dispatchId, dispatchId)
    assert.equal(result.proxyBytes, 0)
    assert.ok(result.startedAt && result.endedAt)
  } finally {
    const ids = sessionId ? [sessionId] : (await client.findByDispatch(dispatchId)).map(row => row.id)
    for (const id of ids) await client.endSession(id)
  }
})
