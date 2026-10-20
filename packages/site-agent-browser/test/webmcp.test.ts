import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { registerPageWebMcp } from '../src/webmcp.js'
import type { PageTools } from '../src/page-tools.js'

const tools = (): PageTools => ({
  descriptors: [{ name: 'page_inspect', description: 'Current page only', inputSchema: { type: 'object' } }],
  inspect: async () => ({ status: 'observed' }),
  execute: async (name, input) => ({ status: 'observed', value: { name, input } }),
  invalidate: () => undefined,
  dispose: () => undefined,
})

describe('document-first WebMCP registration', () => {
  it('shares the bounded registry callback and owns registration with an AbortSignal', async () => {
    let signal: AbortSignal | null = null
    let execute: ((input: unknown) => Promise<unknown>) | undefined
    const document = { modelContext: { registerTool: async (
      tool: { execute: typeof execute }, owner: { signal: AbortSignal },
    ) => {
      signal = owner.signal
      execute = tool.execute
    } } } as unknown as Document
    const dispose = await registerPageWebMcp(document, tools())
    assert.deepEqual(await execute?.({ limit: 10 }), {
      status: 'observed', value: { name: 'page_inspect', input: { limit: 10 } },
    })
    assert.equal((signal as AbortSignal | null)?.aborted, false)
    dispose()
    assert.equal((signal as AbortSignal | null)?.aborted, true)
  })

  it('does not install a native API when unavailable', async () => {
    const document = {} as Document
    const dispose = await registerPageWebMcp(document, tools())
    dispose()
    assert.equal('modelContext' in document, false)
  })

  it('retires partial registrations if the browser refuses a later tool', async () => {
    let signal: AbortSignal | null = null
    let count = 0
    const document = { modelContext: { registerTool: async (_tool: unknown, owner: { signal: AbortSignal }) => {
      signal = owner.signal
      if (++count === 2) throw new Error('refused')
    } } } as unknown as Document
    const registry = tools()
    registry.descriptors.push({ ...registry.descriptors[0]!, name: 'page_click' })
    await assert.rejects(registerPageWebMcp(document, registry), /refused/)
    assert.equal((signal as AbortSignal | null)?.aborted, true)
  })
})
