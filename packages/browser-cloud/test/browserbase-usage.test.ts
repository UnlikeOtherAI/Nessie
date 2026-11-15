import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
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
