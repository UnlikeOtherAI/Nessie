import type { NessieConfig } from '@nessie/config'
import type { RateLimitRule } from './rate-limit.js'

/**
 * Store-key buckets for the rate limiter (issue #211). The bucket lives in the
 * store key (`sha256(bucket:identity)`), the audit resourceId, and the
 * ops-health breakdown — never in the rule, which is only `{max, windowMs}`
 * thresholds loaded from config.
 *
 * Every name here MUST also exist under `config.api.rateLimit`: `rateLimitFor`
 * indexes the config object by this union, so adding a bucket without its rule
 * (or renaming one on either side) is a compile error rather than a call site
 * quietly borrowing an unrelated rule the way `ssoAuthorizeIp` borrowed
 * `mcpOauthIp` (2026-09-05 review, FO3-7).
 */
export const RATE_LIMIT_BUCKETS = {
  loginIp: 'auth.login.ip',
  loginAccount: 'auth.login.account',
  refreshIp: 'auth.refresh.ip',
  refreshAccount: 'auth.refresh.account',
  bootstrapIp: 'auth.bootstrap.ip',
  ssoAuthorizeIp: 'auth.sso_authorize.ip',
  mcpOauthIp: 'mcp.oauth.ip',
  // Inbound: a program registering itself to sign in to the MCP endpoint.
  agentClientRegistrationIp: 'mcp.agent_client_registration.ip',
  mcpSecretWriteIp: 'mcp.secret_write.ip',
  mcpSecretWriteAccount: 'mcp.secret_write.account',
  executorDaemonIp: 'executor.daemon.ip',
  // A model host's connection challenge: one per connection, for every model
  // source on every computer behind one address.
  localInferenceChallengeIp: 'local_inference.challenge.ip',
  stepUpIp: 'auth.step_up.ip',
  stepUpAccount: 'auth.step_up.account',
  // Showing a secret's value, per person (docs/secret-management-spec.md).
  secretRevealAccount: 'secret.reveal.account',
  // Personal model subscriptions. `start` mints a device code at a shared
  // public client, and `poll` reaches the provider on Nessie's server IP —
  // unbounded, one member could get that client throttled for everyone.
  subscriptionDeviceIp: 'model_subscription.device.ip',
  subscriptionDeviceAccount: 'model_subscription.device.account',
  // Applied by the global hook (`resolveGlobalRateLimitBucket`), not by a
  // handler. The first four carry the thresholds of the in-process limiter
  // this replaced (FO3-3/FO4-1); the rest close the public-route coverage gap
  // (FO3-7/F5-5).
  threadMessageIp: 'api.thread_message.ip',
  mailboxDiscoverIp: 'api.mailbox_discover.ip',
  agentWriteIp: 'api.agent_write.ip',
  authMeIp: 'auth.me.ip',
  landingTeamsIp: 'auth.landing_teams.ip',
  hostsTeamIp: 'api.hosts_team.ip',
  triggerWebhookIp: 'trigger.webhook.ip',
  commsWebhookIp: 'comms.webhook.ip',
  boardSourceWebhookIp: 'board_source.webhook.ip',
  channelWebhookIp: 'channel.webhook.ip',
  // Handler-applied, keyed by the webhook rather than the address.
  channelWebhookHook: 'channel.webhook.hook',
  agentEmailInboundIp: 'agent_email.inbound.ip',
  executorDaemonSessionIp: 'executor.daemon_session.ip',
  // The one daemon route that carries bytes, with a body limit raised to a
  // 4 MiB image's base64: the session floor would let one IP send gigabytes.
  executorAttachmentIp: 'executor.attachment.ip',
  // Folder sync: the signed JSON routes, the download route, and the upload
  // part route, each apart.
  executorSyncIp: 'executor.sync.ip',
  executorSyncDownloadIp: 'executor.sync_download.ip',
  executorSyncBytesIp: 'executor.sync_bytes.ip',
  publicRouteIp: 'api.public.ip',
  // Dictation is handler-applied, not global: the transcription route is
  // authenticated, so it is limited per account as well as per IP.
  voiceTranscriptionIp: 'voice.transcription.ip',
  voiceTranscriptionAccount: 'voice.transcription.account',
  telephoneVerificationIp: 'telephone.verification.ip',
  telephoneVerificationAccount: 'telephone.verification.account',
  // Newsletter signup forms are handler-applied: the submit answers a refusal
  // in the form's own words, with 200, as the embed script expects.
  newsletterSubscribeIp: 'newsletter.subscribe.ip',
  newsletterSubscribeForm: 'newsletter.subscribe.form',
  newsletterSignupAddress: 'newsletter.signup.address',
  newsletterSubscribePlainIp: 'newsletter.subscribe.plain_ip',
  newsletterSignupAddressDay: 'newsletter.signup.address_day',
  newsletterChallengeIp: 'newsletter.challenge.ip',
  // Contact forms, likewise handler-applied, with buckets of their own.
  contactSubmitIp: 'contact.submit.ip',
  contactSubmitPlainIp: 'contact.submit.plain_ip',
  contactSubmitForm: 'contact.submit.form',
  contactMarketingAddress: 'contact.marketing.address',
  contactMarketingAddressDay: 'contact.marketing.address_day',
  contactChallengeIp: 'contact.challenge.ip',
  sharedDocumentIp: 'document.shared.ip',
  sharedDocumentToken: 'document.shared.token',
} as const

export type RateLimitBucketName = keyof typeof RATE_LIMIT_BUCKETS

/**
 * The one bucket→rule pairing. Every guard resolves its `{bucket, rule}` pair
 * through here instead of naming a bucket beside a hand-picked
 * `config.api.rateLimit.<something>`, so the two halves cannot drift apart.
 */
export const rateLimitFor = (
  config: NessieConfig,
  name: RateLimitBucketName,
): { bucket: string; rule: RateLimitRule } =>
  rateLimitForRules(config.api.rateLimit, name)

/**
 * The same pairing for a guard that is handed `config.api.rateLimit` rather
 * than the whole config (`requireFreshExecutorPasswordVerification`). It is
 * where `rateLimitFor` resolves to, so there is still one table lookup and one
 * compile-checked union — not a second, parallel pairing.
 */
export const rateLimitForRules = (
  rules: NessieConfig['api']['rateLimit'],
  name: RateLimitBucketName,
): { bucket: string; rule: RateLimitRule } => ({
  bucket: RATE_LIMIT_BUCKETS[name],
  rule: rules[name],
})
