import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, McpTransportConfig } from '@nessie/schemas'
import { catalogContentDigest } from '@nessie/runtime'
import { isSuperAdminUser } from '../mcp-catalog.js'
import { toJsonRecord } from '../mcp-catalog-guards.js'
import { discoverAppCapabilities, type CapabilityDiscoveryOptions } from './app-capabilities.js'
import { appConfigurationIdentity, type AppSnapshotRow } from './app-curation-snapshot.js'

/** Only this explicit privileged check may copy public discovery into global review evidence. */
export const capturePublicAppContent = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, row: AppSnapshotRow,
  options: CapabilityDiscoveryOptions = {},
): Promise<Record<string, unknown> | null> => {
  if (!await isSuperAdminUser(prisma, actor)) return null
  const config = toJsonRecord(row.defaultTransportConfig)
  // An authenticated account can advertise private/user-specific content. It is never platform evidence.
  if (row.authMethod !== 'none' || row.organizationId !== null) return null
  if ((config.transport !== 'http' && config.transport !== 'sse') || typeof config.url !== 'string') return null
  let endpoint: URL
  try { endpoint = new URL(config.url) } catch { return null }
  if (endpoint.username || endpoint.password || endpoint.search) return null
  if (Object.keys(config).some((key) => key !== 'transport' && key !== 'url')) return null
  const result = await discoverAppCapabilities(config as McpTransportConfig, { ...options, completeMetadata: true })
  if (!result.initializationSuccessful || result.descriptors === null) return null
  return {
    tools: result.descriptors, resources: result.resources ?? [], prompts: result.prompts ?? [],
    resourceTemplates: result.resourceTemplates ?? [],
    // Prompt templates are not available from prompts/list. Never call unknown prompts or read user resources.
    complete: result.listingsComplete === true && Array.isArray(result.resources)
      && Array.isArray(result.prompts) && result.promptCount === 0,
    configuration: appConfigurationIdentity(row),
  }
}

export const sameCapturedContent = (left: unknown, right: unknown): boolean =>
  catalogContentDigest({ format: 1, subjectKind: 'mcp_app', metadata: { value: left }, documents: [],
    dependenciesComplete: true }) === catalogContentDigest({ format: 1, subjectKind: 'mcp_app',
    metadata: { value: right }, documents: [], dependenciesComplete: true })
