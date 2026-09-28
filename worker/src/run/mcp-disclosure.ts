import type { PrismaClient } from '@prisma/client'
import type { ConsumedSourceSink } from './execute/disclosure-basis.js'
import type { McpToolEntry } from './mcp-toolset.js'

/** Record private connector metadata or output before it enters a run. */
export const recordMcpSourceScope = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink | undefined,
  scope: { scopeType: string; scopeId: string },
): Promise<void> => {
  if (!sink || scope.scopeType === 'system' || scope.scopeType === 'organization') return
  if (scope.scopeType === 'channel') {
    const channel = await prisma.channel.findUnique({ where: { id: scope.scopeId },
      select: { type: true, visibility: true } })
    if (channel?.type === 'standard' && channel.visibility === 'public') return
  }
  sink.add(scope)
}

/** A paged service index exposes only the labels and operations on that page. */
export const recordMcpGuidePageSources = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink | undefined,
  entries: readonly McpToolEntry[],
  output: string,
): Promise<void> => {
  if (!sink) return
  const page = JSON.parse(output) as { operations?: Array<{ id?: string }> }
  const exposed = new Set((page.operations ?? []).map((item) => item.id))
  const scopes = new Map<string, { scopeType: string; scopeId: string }>()
  for (const entry of entries) {
    if (!exposed.has(entry.exposedName) && !exposed.has(`group:${entry.instanceId}`)) continue
    scopes.set(`${entry.scopeType}:${entry.scopeId}`, { scopeType: entry.scopeType,
      scopeId: entry.scopeId })
  }
  for (const scope of scopes.values()) await recordMcpSourceScope(prisma, sink, scope)
}

/** Loading exact schemas also discloses descriptions to the provider context. */
export const recordMcpLoadedSources = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink | undefined,
  entries: readonly McpToolEntry[],
  operationIds: unknown,
): Promise<void> => {
  if (!sink || !Array.isArray(operationIds)) return
  const ids = new Set(operationIds.filter((id): id is string => typeof id === 'string'))
  const scopes = new Map<string, { scopeType: string; scopeId: string }>()
  for (const entry of entries) {
    if (!ids.has(entry.exposedName)) continue
    scopes.set(`${entry.scopeType}:${entry.scopeId}`, { scopeType: entry.scopeType,
      scopeId: entry.scopeId })
  }
  for (const scope of scopes.values()) await recordMcpSourceScope(prisma, sink, scope)
}
