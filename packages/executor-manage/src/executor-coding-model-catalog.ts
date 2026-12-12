import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, ExecutorCodingModelCatalogSchema, ExecutorLocalMcpReportSchema,
} from '@nessie/schemas'

/** The caller already holds access to this computer and its reviewed coding-sessions revision. */
export const reportedCodingModelCatalog = (localMcp: unknown, configDigest: string) => {
  const report = ExecutorLocalMcpReportSchema.safeParse(localMcp)
  const bridge = report.data?.find(entry =>
    entry.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME && entry.available)
  const catalog = ExecutorCodingModelCatalogSchema.safeParse(bridge?.codingModelCatalog).data
  return catalog?.configDigest === configDigest ? catalog : undefined
}
