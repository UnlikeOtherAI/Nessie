import { SLACK_MESSAGE_POST_TOOL_ID } from '@nessie/runtime'

/**
 * Builtins an operator setting keeps out of every run on this deployment, so
 * a model is never offered a tool the deployment cannot carry out. Posting to
 * Slack waits for `NESSIE_SLACK_POSTING_ENABLED` (config
 * `integrations.slackPostingEnabled`), turned on only once the Slack app
 * registration lists `chat:write` (docs/standards/comms-connector.md →
 * "Posting to Slack"). The handler checks the same setting on every call.
 */
export type OperatorToolGates = { slackPostingEnabled: boolean }

export const operatorWithheldToolIds = (gates: OperatorToolGates): readonly string[] =>
  gates.slackPostingEnabled ? [] : [SLACK_MESSAGE_POST_TOOL_ID]
