import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

/**
 * A failed `web_fetch` that may be a private page tells the agent it can offer
 * a connection — only on the person's live turn, only with both app tools, and
 * only for 401, 403 and 404. The HTTP status travels as a typed fact through
 * Deep Agent's `readWebPage`, never parsed back out of a message.
 *
 * safeFetch pins real sockets, so it is stubbed through a module loader, as in
 * `pa-tool-fetch-timeout.test.ts`: everything re-exports from the built
 * runtime and only the egress helpers are swapped.
 */
const runtimeDistUrl = new URL('../../packages/runtime/dist/index.js', import.meta.url).href
const runtimeStub = [
  `export * from ${JSON.stringify(runtimeDistUrl)}`,
  'export const safeFetch = (url, init, options) => globalThis.__nessieSafeFetchStub(url, init, options)',
  'export const pinnedFetch = (url, init, options) => globalThis.__nessieSafeFetchStub(url, init, options)',
].join('\n')
const runtimeStubUrl = `data:text/javascript,${encodeURIComponent(runtimeStub)}`
const moduleLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nessie/runtime') {
    return { shortCircuit: true, url: ${JSON.stringify(runtimeStubUrl)} }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(moduleLoader)}`, import.meta.url)

const answerWith = (status: number): void => {
  ;(globalThis as Record<string, unknown>).__nessieSafeFetchStub = async () =>
    new Response(status >= 200 && status < 300 ? '<p>Hello</p>' : 'Not Found', {
      status, headers: { 'content-type': 'text/html' },
    })
}

const { collectWebFetchResult, runWebFetchTool } = await import('../src/run/content-tools.js')
const { HttpFetchError } = await import('../src/run/builtin-handlers/index.js')
const { PRIVATE_SOURCE_NOTE } = await import('../src/run/web-gathering-catalog.js')

const PRIVATE_FILE = 'https://github.com/acme/private-repo/blob/main/plan.md'
const BOTH_APP_TOOLS = new Set(['web_fetch', 'app_search', 'app_connect_request'])

const fetchAs = (options: { interactive?: boolean; tools?: ReadonlySet<string> } = {}) => runWebFetchTool({
  run: { interactive: options.interactive ?? true } as never,
  resolvedBuiltinToolIds: options.tools ?? BOTH_APP_TOOLS,
}, PRIVATE_FILE)

const failure = async (work: Promise<unknown>): Promise<InstanceType<typeof HttpFetchError>> => {
  try {
    await work
  } catch (error) {
    assert.ok(error instanceof HttpFetchError, String(error))
    return error
  }
  assert.fail('the fetch should have failed')
}

for (const status of [401, 403, 404]) {
  test(`a ${status} on the person's live turn, with both app tools, carries the connection note`, async () => {
    answerWith(status)
    const error = await failure(fetchAs())
    assert.equal(error.status, status)
    assert.equal(error.message, `Web page returned HTTP ${status}. ${PRIVATE_SOURCE_NOTE}`)
  })
}

test('without both app tools, on an unattended run, or on a 500 the error stays bare', async () => {
  answerWith(404)
  for (const tools of [new Set(['web_fetch']), new Set(['web_fetch', 'app_search']),
    new Set(['web_fetch', 'app_connect_request'])]) {
    assert.equal((await failure(fetchAs({ tools }))).message, 'Web page returned HTTP 404.')
  }
  assert.equal((await failure(fetchAs({ interactive: false }))).message, 'Web page returned HTTP 404.')
  answerWith(500)
  const error = await failure(fetchAs())
  assert.equal(error.status, 500)
  assert.equal(error.message, 'Web page returned HTTP 500.')
})

test('the workflow step’s fetch keeps the bare message', async () => {
  answerWith(404)
  const error = await failure(collectWebFetchResult(PRIVATE_FILE))
  assert.equal(error.message, 'Web page returned HTTP 404.')
  assert.equal(error.status, 404)
})

test('a page that answers keeps its normal result', async () => {
  answerWith(200)
  const result = await fetchAs()
  assert.equal(result.toolName, 'web_fetch')
  assert.match(result.outputPreview, /Hello/)
})
