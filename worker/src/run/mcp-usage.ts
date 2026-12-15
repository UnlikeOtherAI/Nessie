import { captureWorkerFault } from '../instrument.js'
import type { PrismaClient } from '@prisma/client'
import {
  recordConnectorUsage,
  type LedgerAttribution,
} from '@nessie/runtime'

export const recordMcpConnectorUsage = async (
  prisma: PrismaClient,
  attribution: LedgerAttribution,
  input: {
    connectorId: string
    latencyMs: number
    operation: string
    success: boolean
    deepWater?: boolean
    toolCallId?: string
  },
): Promise<void> => {
  await recordConnectorUsage(prisma, {
    attribution,
    event: {
      connectorType: 'mcp',
      connectorId: input.connectorId,
      target: input.operation,
      operation: input.operation,
      success: input.success,
      latencyMs: input.latencyMs,
      metadata: {
        ...(input.deepWater ? { productSlug: 'deep-water', metering: 'operational_only' } : {}),
        ...(input.toolCallId ? { toolCallId: input.toolCallId } : {}),
      },
    },
  }).catch((error: unknown) => {
    captureWorkerFault(error, 'usage_ledger', 'connector_usage_write_failed')
    // Best-effort operational telemetry must not break connector dispatch.
  })
}
