import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { registerPageWebMcp } from '../src/webmcp.js'
import type { PageTools } from '../src/page-tools.js'
import { NATIVE_PAGE_TOOL_PREFIX } from '../src/capability-index.js'

const tools = (): PageTools => ({
  descriptors: [{ name: 'page_inspect', description: 'Current page only', inputSchema: { type: 'object' } }],
  inspect: async () => ({ status: 'observed' }),
  execute: async (name, input) => ({ status: 'observed', value: { name, input } }),
  invalidate: () => undefined,
  resolveControl: () => null,
  dispose: () => undefined,
})

describe('document-first WebMCP registration', () => {
  it('shares the bounded registry callback and owns registration with an AbortSignal', async () => {
    let signal: AbortSignal | null = null
    let execute: ((input: unknown, options: { signal: AbortSignal }) => Promise<unknown>) | undefined
    const document = { modelContext: { registerTool: async (
      tool: { execute: typeof execute }, owner: { signal: AbortSignal },
    ) => {
      signal = owner.signal
      execute = tool.execute
    } } } as unknown as Document
    const dispose = await registerPageWebMcp(document, tools())
    assert.deepEqual(await execute?.({ limit: 10 }, { signal: new AbortController().signal }), {
      status: 'observed', value: { name: 'page_inspect', input: { limit: 10 } },
    })
    assert.equal((signal as AbortSignal | null)?.aborted, false)
    dispose()
    assert.equal((signal as AbortSignal | null)?.aborted, true)
  })

  it('cancels only the requested execution, while disposal also aborts other in-flight work', async () => {
    let execute!: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown>
    let registrationSignal!: AbortSignal
    const document = { modelContext: { registerTool: async (
      tool: { execute: typeof execute }, owner: { signal: AbortSignal },
    ) => { execute = tool.execute; registrationSignal = owner.signal } } } as unknown as Document
    const registry = tools()
    const running: AbortSignal[] = []
    registry.execute = async (_name, _input, signal) => {
      assert.ok(signal)
      running.push(signal)
      const cancelled = { status: 'failed', error: 'cancelled' } as const
      if (signal.aborted) return cancelled
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(cancelled), { once: true }))
    }
    const dispose = await registerPageWebMcp(document, registry)
    const first = new AbortController()
    const second = new AbortController()
    const firstResult = execute({}, { signal: first.signal })
    const secondResult = execute({}, { signal: second.signal })
    first.abort()
    assert.deepEqual(await firstResult, { status: 'failed', error: 'cancelled' })
    assert.equal(running[1]!.aborted, false, 'one user cancellation must leave sibling work running')
    assert.equal(registrationSignal.aborted, false, 'one execution must not remove the registered tools')
    dispose()
    assert.equal(registrationSignal.aborted, true)
    assert.deepEqual(await secondResult, { status: 'failed', error: 'cancelled' })
    assert.equal(second.signal.aborted, false, 'disposing registration must not mutate browser-owned signals')
    assert.deepEqual(await execute({}, { signal: new AbortController().signal }),
      { status: 'failed', error: 'cancelled' }, 'a retired callback must retain its aborted owner')
  })

  it('does not install a native API when unavailable', async () => {
    const document = {} as Document
    const dispose = await registerPageWebMcp(document, tools())
    dispose()
    assert.equal('modelContext' in document, false)
  })

  it('keeps the chat-only screenshot out of native WebMCP registrations and callbacks', async () => {
    const registered: {
      name: string
      execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown>
    }[] = []
    const document = { modelContext: { registerTool: async (tool: typeof registered[number]) => {
      registered.push(tool)
    } } } as unknown as Document
    const registry = tools()
    registry.descriptors.push({ ...registry.descriptors[0]!, name: 'page_screenshot' })
    registry.execute = async (name) => ({ status: 'observed', value: name === 'page_screenshot'
      ? { format: 'jpeg', width: 1, height: 1, dataUrl: 'data:image/jpeg;base64,SECRET' }
      : { name } })

    const dispose = await registerPageWebMcp(document, registry)
    assert.deepEqual(registered.map(({ name }) => name), [`${NATIVE_PAGE_TOOL_PREFIX}page_inspect`])
    assert.equal(registered.some(({ name }) => name.includes('screenshot')), false)
    dispose()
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
