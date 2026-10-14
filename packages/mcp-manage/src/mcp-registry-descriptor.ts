import { fingerprintMcpToolDescriptor } from './mcp-tool-grant-fingerprint.js'
import { mcpToolDescriptorAnnotationsFromMetadata } from './mcp-tool-registry-projection.js'

/** Persisted descriptor authority shared by consent, presentation and dispatch. */
export type McpRegistryDescriptorRow = {
  toolId: string
  transportConfig: unknown
  description: string
  inputSchema: unknown
  outputSchema: unknown
  metadata: unknown
}

export const mcpRegistryDescriptorName = (row: Pick<McpRegistryDescriptorRow, 'toolId' | 'transportConfig'>): string | null => {
  const config = row.transportConfig && typeof row.transportConfig === 'object' && !Array.isArray(row.transportConfig)
    ? row.transportConfig as Record<string, unknown> : {}
  if (typeof config.toolName === 'string' && config.toolName.length > 0) return config.toolName
  const separator = row.toolId.lastIndexOf(':')
  return separator >= 0 && separator < row.toolId.length - 1 ? row.toolId.slice(separator + 1) : null
}

export const mcpRegistryDescriptorFingerprint = (row: McpRegistryDescriptorRow, name: string): string =>
  fingerprintMcpToolDescriptor({
    annotations: mcpToolDescriptorAnnotationsFromMetadata(row.metadata),
    description: row.description, inputSchema: row.inputSchema, name, outputSchema: row.outputSchema,
  })
