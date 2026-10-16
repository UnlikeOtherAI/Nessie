import type { NessieConfig } from '@nessie/config'
import type { RateLimitRule } from './rate-limit.js'

/** Store-key names are domain policy shared by admission and operational reporting. */
export const RATE_LIMIT_BUCKETS = {
  loginIp: 'auth.login.ip', loginAccount: 'auth.login.account', refreshIp: 'auth.refresh.ip',
  refreshAccount: 'auth.refresh.account', bootstrapIp: 'auth.bootstrap.ip',
  ssoAuthorizeIp: 'auth.sso_authorize.ip', mcpOauthIp: 'mcp.oauth.ip',
  mcpSecretWriteIp: 'mcp.secret_write.ip', mcpSecretWriteAccount: 'mcp.secret_write.account',
  executorDaemonIp: 'executor.daemon.ip', stepUpIp: 'auth.step_up.ip', stepUpAccount: 'auth.step_up.account',
  subscriptionDeviceIp: 'model_subscription.device.ip', subscriptionDeviceAccount: 'model_subscription.device.account',
  threadMessageIp: 'api.thread_message.ip', mailboxDiscoverIp: 'api.mailbox_discover.ip',
  agentWriteIp: 'api.agent_write.ip', authMeIp: 'auth.me.ip', landingTeamsIp: 'auth.landing_teams.ip',
  hostsTeamIp: 'api.hosts_team.ip', triggerWebhookIp: 'trigger.webhook.ip', commsWebhookIp: 'comms.webhook.ip',
  boardSourceWebhookIp: 'board_source.webhook.ip', agentEmailInboundIp: 'agent_email.inbound.ip',
  executorDaemonSessionIp: 'executor.daemon_session.ip', executorAttachmentIp: 'executor.attachment.ip',
  publicRouteIp: 'api.public.ip', voiceTranscriptionIp: 'voice.transcription.ip',
  voiceTranscriptionAccount: 'voice.transcription.account',
} as const

export type RateLimitBucketName = keyof typeof RATE_LIMIT_BUCKETS

export const rateLimitForRules = (
  rules: NessieConfig['api']['rateLimit'],
  name: RateLimitBucketName,
): { bucket: string; rule: RateLimitRule } => ({ bucket: RATE_LIMIT_BUCKETS[name], rule: rules[name] })

export const rateLimitFor = (
  config: NessieConfig,
  name: RateLimitBucketName,
): { bucket: string; rule: RateLimitRule } => rateLimitForRules(config.api.rateLimit, name)
