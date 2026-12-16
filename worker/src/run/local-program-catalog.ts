import { createHash, randomUUID } from 'node:crypto'
import { TOOL_CATALOG_NAME, capabilityPurposeBrief, type CatalogOperation, type ToolCatalog } from '@nessie/runtime'
import type { ExecutorMcpTool } from '@nessie/schemas'
import type { ExecutorToolset } from './executor-toolset.js'
import type { LoopResumeState } from './loop-resume.js'
import { runInterruptionOf } from './execute/run-control.js'

export type LocalProgramSource = { server: string; executorId?: string }
export type LocalProgramCall = LocalProgramSource & { tool: string; schemaRevision: string }

/** An omitted/blank optional server searches Nessie's own computer tools. */
export const isLocalProgramInspection = (args: Record<string, unknown>): boolean => (
  (args.action === 'open' || args.action === 'search') && args.capabilityId === 'local-computers'
  && typeof args.server === 'string' && args.server.trim().length > 0
)

/** Strict provider schemas may fill an unused group with an empty string. */
export const computerCatalogArguments = (args: Record<string, unknown>): Record<string, unknown> => (
  args.capabilityId === 'local-computers' && typeof args.groupId === 'string' && !args.groupId.trim()
    ? { ...args, groupId: undefined } : args
)

/** Resolve the transport before reserving time, just as dispatch resolves it. */
export const localProgramTimingName = (name: string, args: Record<string, unknown>,
  calls: ReadonlyMap<string, LocalProgramCall>): string => {
  if (calls.has(name)) return 'executor_mcp_call'
  if (name === TOOL_CATALOG_NAME && isLocalProgramInspection(args)) {
    return 'executor_mcp_tools'
  }
  return name
}

const digest = (value: unknown): string => createHash('sha256')
  .update(JSON.stringify(value)).digest('hex')
const segment = (value: string, limit: number): string =>
  value.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, limit) || 'unnamed'

/** Model-facing names identify the reviewed machine, program, tool, and exact schema. */
export const localProgramOperation = (
  source: LocalProgramSource,
  tool: ExecutorMcpTool,
): { operation: CatalogOperation; call: LocalProgramCall } => {
  const schemaRevision = digest({ description: tool.description, inputSchema: tool.inputSchema })
  const identity = digest({ ...source, tool: tool.name, schemaRevision })
  // OpenAI-compatible function names are limited to 64 characters. The
  // nessie_ identifies a public operation to secret redaction; the full name
  // uses at most 61 characters. The 128-bit digest binds the full source.
  const toolName = `nessie_${segment(source.server, 8)}_${segment(tool.name, 12)}`
    + `_${identity.slice(0, 32)}`
  return {
    operation: {
      capabilityId: 'local-computers',
      sourceToolName: tool.name,
      capabilityLabel: 'Local computers',
      capabilityBrief: 'Use paired computers, their approved programs, terminals, coding sessions, and browsers. '
        + 'Open this capability with a reviewed server to inspect its program operations.',
      descriptor: {
        toolName,
        description: `${tool.description || tool.name} (program ${source.server}`
          + `${source.executorId ? ` on computer ${source.executorId}` : ''}).`,
        inputSchema: tool.inputSchema,
      },
      summary: `${source.server}${source.executorId ? ` on ${source.executorId}` : ''}: ${tool.name}`
        + `${tool.description ? ` — ${tool.description}` : ''}`,
      groupId: `${source.executorId ?? 'bound'}:${source.server}`,
      groupLabel: `${source.server}${source.executorId ? ` on ${source.executorId}` : ''}`,
    },
    call: { ...source, tool: tool.name, schemaRevision },
  }
}

export const localProgramServers = (toolset: Pick<ExecutorToolset, 'descriptors'>): string[] => {
  const descriptor = toolset.descriptors.find((item) => item.toolName === 'executor_mcp_call')
  const schema = descriptor?.inputSchema as { properties?: { server?: { enum?: unknown } } } | undefined
  return Array.isArray(schema?.properties?.server?.enum)
    ? schema.properties.server.enum.filter((server): server is string => typeof server === 'string')
    : []
}

/** Loading a catalog is a read of the existing reviewed executor operation. */
export const inspectLocalProgram = async (
  catalog: ToolCatalog,
  toolset: ExecutorToolset,
  calls: Map<string, LocalProgramCall>,
  source: LocalProgramSource,
  callId: string,
  cursor = 0,
  query?: unknown,
  signal?: AbortSignal,
): Promise<{ output: string; success: boolean; toolCallRecordId?: string }> => {
  const answer = await toolset.mcpCatalog(source.server, callId, source.executorId, signal)
  signal?.throwIfAborted()
  if ('failure' in answer) return answer.failure
  const entries = answer.tools.map((tool) => localProgramOperation(source, tool))
  const groupBrief = capabilityPurposeBrief(answer.purposeDescriptor, answer.catalogueRevision, answer.tools)
  for (const entry of entries) entry.operation.groupBrief = groupBrief
  const current = new Set(entries.map((entry) => entry.operation.descriptor.toolName))
  const old = [...calls].filter(([name, call]) => call.server === source.server
    && call.executorId === source.executorId && !current.has(name))
  catalog.dropOperations(old.map(([name]) => name))
  for (const [name] of old) calls.delete(name)
  catalog.addOperations(entries.map((entry) => entry.operation))
  for (const entry of entries) calls.set(entry.operation.descriptor.toolName, entry.call)
  const opened = catalog.execute({ action: 'search', capabilityId: 'local-computers',
    groupId: `${source.executorId ?? 'bound'}:${source.server}`, cursor, query })
  return { ...opened,
    ...(answer.toolCallRecordId ? { toolCallRecordId: answer.toolCallRecordId } : {}) }
}

/** One run's mutable local-program discovery, never shared with a child run. */
export const createLocalProgramRun = async (input: {
  catalog: ToolCatalog
  toolset: ExecutorToolset
  resume?: LoopResumeState
  selectedOperationIds: ReadonlySet<string> | null
  signal?: AbortSignal
}) => {
  const calls = new Map<string, LocalProgramCall>()
  const sources: LocalProgramSource[] = []
  const servers = !input.selectedOperationIds || input.selectedOperationIds.has('executor_mcp_call')
    ? localProgramServers(input.toolset) : []
  if (input.resume) {
    const previous = input.resume.localProgramSources ?? []
    for (const [index, source] of previous.entries()) {
      if (!servers.includes(source.server)) continue
      if (input.toolset.machines?.length && !input.toolset.machines.some((machine) =>
        machine.executorId === source.executorId && machine.toolNames.has('executor_mcp_call'))) continue
      let result: Awaited<ReturnType<typeof inspectLocalProgram>>
      try {
        result = await inspectLocalProgram(input.catalog, input.toolset, calls, source,
          `catalog-restore-${index}-${randomUUID()}`, 0, undefined, input.signal)
      } catch (error) {
        // Restore runs before the loop's lifecycle boundary. An interrupted
        // read must reach that Stop/Pause boundary, not the run-failure path.
        if (input.signal?.aborted || runInterruptionOf(undefined, error)) break
        throw error
      }
      if (result.toolCallRecordId) await input.toolset.finishCatalogRead(
        result.toolCallRecordId, result.success, source.executorId)
      if (result.success) sources.push(source)
    }
  }
  const sourceFor = (args: Record<string, unknown>): LocalProgramSource | string => {
    const server = args.server
    if (typeof server !== 'string' || !servers.includes(server)) {
      return 'Choose a reviewed program named in the local-computers capability.'
    }
    const executorId = typeof args.executorId === 'string' ? args.executorId : undefined
    if (!input.toolset.machines?.length && executorId) {
      return 'This run is bound to one computer; omit executorId.'
    }
    if (input.toolset.machines?.length && !input.toolset.machines.some((machine) =>
      machine.executorId === executorId && machine.toolNames.has('executor_mcp_tools'))) {
      return 'Choose the executorId of a computer offering that program.'
    }
    return { server, ...(executorId ? { executorId } : {}) }
  }
  const inspect = async (source: LocalProgramSource, callId: string, cursor: number,
    query?: unknown, signal?: AbortSignal) => {
    const result = await inspectLocalProgram(input.catalog, input.toolset, calls, source, callId, cursor, query, signal)
    if (result.success && !sources.some((item) =>
      item.server === source.server && item.executorId === source.executorId)) sources.push(source)
    return result
  }
  const canonical = (name: string, args: Record<string, unknown>) => {
    const call = calls.get(name)
    return call ? { name: 'executor_mcp_call', args: { server: call.server, tool: call.tool,
      arguments: args, ...(call.executorId ? { executorId: call.executorId } : {}) } }
      : { name, args }
  }
  const dispatchArgs = (name: string, supplied: Record<string, unknown>,
    authorized?: Record<string, unknown>): Record<string, unknown> => {
    if (!calls.has(name)) return authorized ?? supplied
    const nested = authorized?.arguments
    return nested && typeof nested === 'object' && !Array.isArray(nested)
      ? nested as Record<string, unknown> : supplied
  }
  return { calls, sources, servers, sourceFor, inspect, canonical, dispatchArgs }
}
