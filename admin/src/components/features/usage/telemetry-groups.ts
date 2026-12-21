export const TOKEN_BY = ['model', 'provider', 'channel', 'run'] as const
type TokenBy = (typeof TOKEN_BY)[number]
export const TOKEN_GROUP: Record<TokenBy, string> = {
  channel: 'channelId',
  model: 'model',
  provider: 'provider',
  run: 'runId',
}
export const CONNECTOR_BY = ['type', 'agent', 'channel', 'connector', 'operation'] as const
type ConnectorBy = (typeof CONNECTOR_BY)[number]
export const CONNECTOR_GROUP: Record<ConnectorBy, string> = {
  agent: 'agentId',
  channel: 'channelId',
  connector: 'connectorId',
  operation: 'operation',
  type: 'connectorType',
}
export const OUTCOME_LABEL_KEY: Record<string, string> = {
  cancelled: 'telemetry.outcome.cancelled',
  completed: 'telemetry.outcome.completed',
  failed: 'telemetry.outcome.failed',
  running: 'telemetry.details.outcomeStillRunning',
  unknown: 'telemetry.details.outcomeNoRun',
}

export const FILE_OPERATION_LABEL_KEY: Record<string, string> = {
  download: 'telemetry.details.downloads',
  upload: 'telemetry.details.uploads',
}
