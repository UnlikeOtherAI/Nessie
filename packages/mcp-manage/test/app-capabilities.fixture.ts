import type { McpClientManager, McpConnectionId, McpToolDescriptor } from '@nessie/mcp-client'
import type { ManagerFactory } from '../src/index.js'
import type { McpCapabilityListing } from '../src/apps/app-capabilities.js'

/** Advertised-capability transport with observable open/list/close and prohibited tool calls. */
export const ENDPOINT = 'https://93.184.216.34/mcp'

type FakeManagerSpec = {
  open?: () => Promise<McpConnectionId> | McpConnectionId
  listTools?: () => Promise<unknown> | unknown
  /** What the handshake advertised; absent means "advertised nothing". */
  advertised?: { tools: boolean; resources: boolean; prompts: boolean }
  resources?: readonly unknown[]
  prompts?: readonly unknown[]
}

type ManagerCalls = {
  opened: number
  closed: number
  closedAll: number
  toolsCalled: number
}

export const makeFakeManagerFactory = (
  spec: FakeManagerSpec = {},
): { factory: ManagerFactory; calls: ManagerCalls } => {
  const calls: ManagerCalls = { opened: 0, closed: 0, closedAll: 0, toolsCalled: 0 }
  const factory: ManagerFactory = () =>
    ({
      open: async () => {
        calls.opened += 1
        if (spec.open) return (await spec.open()) as McpConnectionId
        return 'fake-conn-id' as McpConnectionId
      },
      listTools: async () => {
        if (spec.listTools) return (await spec.listTools()) as McpToolDescriptor[]
        return []
      },
      serverCapabilities: () => spec.advertised ?? null,
      listResources: async () => [...(spec.resources ?? [])],
      listPrompts: async () => [...(spec.prompts ?? [])],
      callTool: async () => {
        calls.toolsCalled += 1
        return { isError: false, content: [] }
      },
      close: async () => {
        calls.closed += 1
      },
      closeAll: async () => {
        calls.closedAll += 1
      },
    }) as unknown as McpClientManager
  return { factory, calls }
}

type ListingCalls = { resources: number; prompts: number }

export const makeListing = (
  advertised: { resources: boolean; prompts: boolean },
  entries: { resources?: readonly unknown[] | Error; prompts?: readonly unknown[] | Error } = {},
): { listing: McpCapabilityListing; calls: ListingCalls } => {
  const calls: ListingCalls = { resources: 0, prompts: 0 }
  const answer = async (
    kind: keyof ListingCalls,
    value: readonly unknown[] | Error | undefined,
  ): Promise<readonly unknown[]> => {
    calls[kind] += 1
    if (value instanceof Error) throw value
    return value ?? []
  }
  return {
    listing: {
      advertised,
      listResources: () => answer('resources', entries.resources),
      listPrompts: () => answer('prompts', entries.prompts),
    },
    calls,
  }
}

export const descriptors: McpToolDescriptor[] = [
  { name: 'tool_a', inputSchema: {} },
  { name: 'tool_b', inputSchema: {}, description: 'second' },
]

