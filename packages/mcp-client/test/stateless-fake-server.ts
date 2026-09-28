/**
 * A stateless MCP server over streamable HTTP, answering the way DeepCRM does
 * (deepcrm.live `docs/mcp-surface.md` §0): one JSON-RPC request per POST
 * answered as `application/json`, no session, `GET` refused with 405.
 *
 * It is hand-rolled JSON-RPC rather than the SDK's server on purpose: what it
 * pins is the wire — the headers and `_meta` the client puts on every request,
 * and the MRTR and Task shapes a 2026-07-28 server sends back — so an SDK
 * upgrade on either side cannot quietly make the two agree on something else.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

export type RecordedRequest = {
  headers: IncomingMessage['headers']
  body: { id?: number | string; method: string; params?: Record<string, unknown> }
}

export type StatelessFake = {
  url: string
  requests: RecordedRequest[]
  close: () => Promise<void>
}

const GROUP_RECORDS = { id: 'records', label: 'Records', order: 2 }

export const FAKE_TOOLS = [
  {
    name: 'crm_record_get',
    description: 'Fetch one visible record by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    annotations: { readOnlyHint: true },
    _meta: { 'live.deepcrm/group': GROUP_RECORDS, 'live.deepcrm/access': 'standard' },
  },
  {
    name: 'crm_merge_records',
    description: 'Merge duplicate records into a survivor.',
    inputSchema: { type: 'object', properties: { survivor_id: { type: 'string' } } },
  },
]

export const FAKE_TASK = {
  taskId: 'task-1',
  status: 'working',
  ttl: 60_000,
  createdAt: '2026-09-29T10:00:00.000Z',
  lastUpdatedAt: '2026-09-29T10:00:01.000Z',
  pollInterval: 500,
}

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Buffer))
  return Buffer.concat(chunks).toString('utf8')
}

const text = (value: unknown) => [{ type: 'text', text: JSON.stringify(value) }]

const answer = (method: string, params: Record<string, unknown>): Record<string, unknown> => {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params.protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
          prompts: {},
          tasks: { cancel: {}, requests: { tools: { call: {} } } },
        },
        serverInfo: { name: 'stateless-fake', version: '0.0.0' },
      }
    case 'tools/list':
      return { tools: FAKE_TOOLS, ttlMs: 300_000, _meta: { 'live.deepcrm/etag': 'build-7' } }
    case 'tools/call': {
      if (params.name === 'crm_export') {
        return { task: FAKE_TASK, content: text({ task: FAKE_TASK }), structuredContent: { task: FAKE_TASK } }
      }
      if (params.name === 'crm_merge_records' && params.requestState === undefined) {
        return {
          content: [],
          resultType: 'input_required',
          inputRequests: {
            approval: {
              method: 'elicitation/create',
              params: {
                mode: 'form',
                message: 'Approve merging B into A?',
                requestedSchema: { type: 'object', properties: { approved: { type: 'boolean' } } },
              },
            },
            // A malformed entry the client must not hand on as a request.
            broken: { method: 'sampling/createMessage', params: {} },
          },
          requestState: 'sealed-state-1',
        }
      }
      const payload = {
        arguments: params.arguments ?? null,
        inputResponses: params.inputResponses ?? null,
      }
      return { resultType: 'complete', content: text(payload), structuredContent: payload }
    }
    case 'tasks/get':
      return { ...FAKE_TASK, taskId: params.taskId }
    case 'tasks/cancel':
      return { ...FAKE_TASK, taskId: params.taskId, status: 'cancelled' }
    case 'tasks/result':
      return { resultType: 'complete', content: text({ rows: 3 }), structuredContent: { rows: 3 } }
    case 'resources/read':
      return {
        contents: [{ uri: params.uri, mimeType: 'text/markdown', text: '# Filtering' }],
        ttlMs: 300_000,
        _meta: { 'live.deepcrm/etag': 'help-1' },
      }
    case 'prompts/get':
      return {
        description: 'Qualify a lead.',
        messages: [{ role: 'user', content: { type: 'text', text: 'Call crm_search first.' } }],
      }
    default:
      throw new Error(`unexpected method ${method}`)
  }
}

export async function startStatelessFake(): Promise<StatelessFake> {
  const requests: RecordedRequest[] = []

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.end()
      return
    }
    const body = JSON.parse(await readBody(req)) as RecordedRequest['body']
    requests.push({ headers: req.headers, body })
    if (body.id === undefined) {
      res.statusCode = 202
      res.end()
      return
    }
    const result = answer(body.method, body.params ?? {})
    res.statusCode = 200
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }))
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      res.statusCode = 500
      res.end(String(error))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('failed to bind stateless fake')

  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}
