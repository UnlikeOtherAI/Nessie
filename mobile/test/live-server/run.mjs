// The real API and worker for the installed apps, on a disposable database: what the made-up answers of
// `tablet-native/server.mjs` cannot show, such as two people in one document. README.md there says how to use it.
//
// The apps take plain HTTP from 127.0.0.1:6517 only, so this door stands in front of the API there. It turns the
// fixture's one-off login codes into sign-ins of the made-up people below and passes everything else on.
import { createServer, request } from 'node:http'
import { connect } from 'node:net'
import { withPermissionDatabase, pnpm } from '../../../scripts/agent-permissions/suite-database.mjs'
import { createMockLlmServer } from '../../../packages/mock-llm/dist/index.js'
import { SIGN_IN_CODE } from '../tablet-native/sign-in.mjs'
import { startWidgetDesigner } from './widget-designer.mjs'

const PORT = Number(process.env.TABLET_NATIVE_PORT || 6517)
// Where the door listens on this machine, when another session's server already has 6517 here. The apps' own address
// stays 6517, because a tunnel leads there; the API's port moves with NAV_E2E_API_PORT.
const DOOR_PORT = Number(process.env.LIVE_SERVER_DOOR_PORT || PORT)
const OWNER = { displayName: 'Olive Owner', email: 'olive@example.com', password: 'olive-owner-password' }
const COLLEAGUES = [
  { displayName: 'Ada Sheets', email: 'ada@example.com', password: 'ada-sheets-password' },
  { displayName: 'Bruno Cells', email: 'bruno@example.com', password: 'bruno-cells-password' },
]
/** The fixture's code signs in the owner; the same code ending in 1 or 2 signs in a colleague. */
const codeOf = index => SIGN_IN_CODE.slice(0, -1) + index
const people = new Map([OWNER, ...COLLEAGUES].map((person, index) => [codeOf(index), person]))

const model = await createMockLlmServer({
  port: 0,
  scenario: {
    name: 'installed-apps',
    defaults: { latencyMs: 0, model: 'mock-model' },
    turns: Array.from({ length: 400 }, () => ({
      latencyMs: 400,
      stream: { chunkDelayMs: 40, chunkSize: 12 },
      text: 'This is a **test answer** from the stand-in model.\n\n1. It arrives in pieces.\n2. It has a `list`.',
      toolCalls: [],
      usage: {},
    })),
  },
})

const designer = await startWidgetDesigner(model.url.replace(/\/v1$/, ''))

const readBody = async incoming => {
  const chunks = []
  for await (const chunk of incoming) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/** Passes one request to the API with the headers the app sent, and the answer back as it arrives. */
function pass(api, incoming, response, { path = incoming.url, body } = {}) {
  const headers = { ...incoming.headers }
  if (body) headers['content-length'] = String(body.length)
  const onward = request({ host: '127.0.0.1', port: api, path, method: incoming.method, headers }, answer => {
    response.writeHead(answer.statusCode, answer.headers)
    answer.pipe(response)
  })
  onward.on('error', () => { if (response.headersSent) response.destroy(); else response.writeHead(502).end() })
  response.on('close', () => onward.destroy())
  if (body) onward.end(body)
  else incoming.pipe(onward)
}

function openDoor(api) {
  const door = createServer(async (incoming, response) => {
    if (incoming.method !== 'POST' || incoming.url !== '/api/auth/debug-login/redeem') {
      return pass(api, incoming, response)
    }
    const person = people.get(JSON.parse(await readBody(incoming)).token)
    if (!person) {
      response.writeHead(401, { 'content-type': 'application/json' })
      return response.end(JSON.stringify({
        error: { code: 'LOGIN_CODE_INVALID', message: 'This login code is invalid.' },
      }))
    }
    pass(api, incoming, response, { path: '/api/auth/session',
      body: Buffer.from(JSON.stringify({ email: person.email, password: person.password, providerId: 'local' })) })
  })
  door.on('upgrade', (incoming, socket, head) => {
    const onward = connect(api, '127.0.0.1', () => {
      onward.write(`${incoming.method} ${incoming.url} HTTP/1.1\r\n`)
      for (let at = 0; at < incoming.rawHeaders.length; at += 2) {
        onward.write(incoming.rawHeaders[at] + ': ' + incoming.rawHeaders[at + 1] + '\r\n')
      }
      onward.write('\r\n')
      onward.write(head)
      socket.pipe(onward).pipe(socket)
    })
    onward.on('error', () => socket.destroy())
    socket.on('error', () => onward.destroy())
  })
  return new Promise(resolve => door.listen(DOOR_PORT, '127.0.0.1', () => resolve(door)))
}

await withPermissionDatabase('installed_apps', async ({ url }) => {
  const database = url('installed_apps')
  Object.assign(process.env, {
    DATABASE_URL: database,
    // A real model, for a check that made-up answers cannot give: LIVE_SERVER_MODEL_BASE_URL and _NAME.
    NESSIE_MODEL_BASE_URL: process.env.LIVE_SERVER_MODEL_BASE_URL || designer.url + '/v1',
    ...(process.env.LIVE_SERVER_MODEL_NAME ? { NESSIE_MODEL_NAME: process.env.LIVE_SERVER_MODEL_NAME } : {}),
    // Every device signs in from one address, again and again.
    NESSIE_RATE_LIMIT_LOGIN_IP_MAX: '2000',
    NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX: '2000',
    NAV_E2E_API_PORT: process.env.NAV_E2E_API_PORT || '15454',
    // The apps name the address they talk to as their origin, and the API trusts its own Admin's.
    NAV_E2E_ADMIN_PORT: String(PORT),
    NAV_E2E_SERVER_LOGS: '1',
  })
  pnpm(['--filter', '@nessie/api', 'exec', 'prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma'])
  // These read the settings above when they load.
  const { API_PORT } = await import('../../../admin/e2e/navigation/lib/config.mjs')
  const { startApi, stopProcess, readBootstrapToken } = await import('../../../admin/e2e/navigation/lib/servers.mjs')
  const { addColleagues, call } = await import('../../../admin/e2e/spreadsheets/lib/seed.mjs')
  const api = await startApi({ reuseExisting: false })
  try {
    const { token } = await call('/api/auth/bootstrap', {
      method: 'POST', body: { ...OWNER, bootstrapToken: readBootstrapToken(api) },
    })
    const me = await call('/api/auth/me', { token })
    const [project] = await call('/api/v1/tasks/projects', { token })
    await addColleagues({
      organizationId: me.context.organizationId, projectId: project.id, people: COLLEAGUES,
    })
    const door = await openDoor(API_PORT)
    console.log(`Nessie for the installed apps: http://127.0.0.1:${DOOR_PORT}`)
    for (const [code, person] of people) console.log(`One-off login code of ${person.displayName}: ${code}`)
    await Promise.race([
      api.exited,
      new Promise(resolve => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve) }),
    ])
    door.close()
    door.closeAllConnections()
  } finally {
    await stopProcess(api)
    await designer.close()
    await model.close()
  }
})
