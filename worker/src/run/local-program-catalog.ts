import { createHash } from 'node:crypto'
import type { CatalogOperation, ToolCatalog } from '@nessie/runtime'
import type { ExecutorMcpTool } from '@nessie/schemas'
import type { ExecutorToolset } from './executor-toolset.js'
import type { LoopResumeState } from './loop-resume.js'

export type LocalProgramSource = { server: string; executorId?: string }
export type LocalProgramCall = LocalProgramSource & { tool: string; schemaRevision: string }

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
  const toolName = `local_program_${segment(source.executorId ?? 'bound', 12)}`
    + `_${segment(source.server, 16)}_${segment(tool.name, 25)}_${identity.slice(0, 24)}`
  return {
    operation: {
      capabilityId: 'local-computers',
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
    },
    call: { ...source, tool: tool.name, schemaRevision },
  }
}

export const localProgramServers = (toolset: ExecutorToolset): string[] => {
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
): Promise<{ output: string; success: boolean; toolCallRecordId?: string }> => {
  const answer = await toolset.mcpCatalog(source.server, callId, source.executorId)
  if ('failure' in answer) return answer.failure
  const entries = answer.tools.map((tool) => localProgramOperation(source, tool))
  const current = new Set(entries.map((entry) => entry.operation.descriptor.toolName))
  const old = [...calls].filter(([name, call]) => call.server === source.server
    && call.executorId === source.executorId && !current.has(name))
  catalog.dropOperations(old.map(([name]) => name))
  for (const [name] of old) calls.delete(name)
  catalog.addOperations(entries.map((entry) => entry.operation))
  for (const entry of entries) calls.set(entry.operation.descriptor.toolName, entry.call)
  const opened = catalog.execute({ action: 'open', capabilityId: 'local-computers', cursor })
  const page = JSON.parse(opened.output) as Record<string, unknown>
  return { ...opened, output: JSON.stringify({ ...page, inspectedProgram: source }),
    ...(answer.toolCallRecordId ? { toolCallRecordId: answer.toolCallRecordId } : {}) }
}

/** One run's mutable local-program discovery, never shared with a child run. */
export const createLocalProgramRun = async (input: {
  catalog: ToolCatalog
  toolset: ExecutorToolset
  resume?: LoopResumeState
  selectedOperationIds: ReadonlySet<string> | null
}) => {
  const calls = new Map<string, LocalProgramCall>()
  const sources: LocalProgramSource[] = []
  const servers = !input.selectedOperationIds || input.selectedOperationIds.has('executor_mcp_call')
    ? localProgramServers(input.toolset) : []
  if (input.resume) {
    const previous = [...(input.resume.localProgramSources ?? [])]
    for (const recorded of Object.values(input.resume.toolResults)) {
      if (recorded.toolName !== 'tool_catalog' || !recorded.success) continue
      try {
        const source = (JSON.parse(recorded.output) as { inspectedProgram?: LocalProgramSource }).inspectedProgram
        if (source && typeof source.server === 'string' && !previous.some((entry) =>
          entry.server === source.server && entry.executorId === source.executorId)) previous.push(source)
      } catch { /* Other gateway receipts do not inspect a local program. */ }
    }
    for (const [index, source] of previous.entries()) {
      if (!servers.includes(source.server)) continue
      if (input.toolset.machines?.length && !input.toolset.machines.some((machine) =>
        machine.executorId === source.executorId && machine.toolNames.has('executor_mcp_call'))) continue
      const result = await inspectLocalProgram(input.catalog, input.toolset, calls, source,
        `catalog-restore-${index}`)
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
  const inspect = async (source: LocalProgramSource, callId: string, cursor: number) => {
    const result = await inspectLocalProgram(input.catalog, input.toolset, calls, source, callId, cursor)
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
