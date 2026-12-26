import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  type NessieConfig,
  NessieConfigSchema,
  type NessieMode,
  type RuntimeCapabilities,
  RuntimeCapabilitiesSchema,
  DEFAULT_AGENT_STORE_REVIEW_MODEL,
  DEFAULT_DEEPCRM_MCP_URL,
} from './config-schema.js'
import { assertLocalOnlyCapability, FILESYSTEM_STORAGE } from './local-only.js'
import { parseEncryptionKeyRingEnv } from './encryption-key-ring.js'
import { parseOriginAllowlist } from './origin-allowlist.js'
import { applyTeamDataEnv, DEFAULT_TEAM_DATA_CONFIG, TEAM_DATA_ENV_MAP } from './team-data-config.js'

export const ConfigEnvMap = {
  NESSIE_MODE: 'mode',
  NESSIE_SITE_AGENT_PILOT_INSTALLATION_ID: 'integrations.siteAgentPilotInstallationId',
  NESSIE_DEEPCRM_MCP_URL: 'integrations.deepCrmMcpUrl',
  NESSIE_OPENAI_APPS_CHALLENGE: 'integrations.openAiAppsChallenge',
  NESSIE_GLAMA_CLAIM: 'integrations.glamaClaim',
  NESSIE_GOOGLE_APPROVED_CAPABILITIES: 'integrations.googleApprovedCapabilities',
  NESSIE_SLACK_POSTING_ENABLED: 'integrations.slackPostingEnabled',
  NESSIE_AUTH_AUTO_REDIRECT: 'auth.autoRedirectToSso',
  NESSIE_AUTH_SECRET: 'auth.secret',
  NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: 'encryption.activeKeyVersion',
  NESSIE_ENCRYPTION_LEGACY_KEY: 'encryption.legacyKey',
  NESSIE_AUTH_TOKEN_TTL: 'auth.tokenTtlSeconds',
  NESSIE_AUTH_REFRESH_TOKEN_TTL: 'auth.refreshTokenTtlSeconds',
  NESSIE_DB_URL: 'database.url',
  // Postgres pool sizing per process. Until these existed only
  // `nessie.config.json` could move them, so a containerised deployment was
  // pinned to the 10/2 defaults; at ~22 connections per API replica
  // (`poolMax * 2 + 2` — the arithmetic is spelled out in `api/src/index.ts`,
  // which owns it) that is what makes the connection ceiling scale with
  // replica count.
  NESSIE_DB_POOL_MAX: 'database.poolMax',
  NESSIE_DB_POOL_MIN: 'database.poolMin',
  NESSIE_DB_SLOW_QUERY_MS: 'database.slowQueryMs',
  NESSIE_SHUTDOWN_TIMEOUT_MS: 'shutdownTimeoutMs',
  NESSIE_SLOW_REQUEST_MS: 'slowRequestMs',
  NESSIE_STORAGE_PROVIDER: 'storage.provider',
  NESSIE_STORAGE_BUCKET: 'storage.bucket',
  NESSIE_STORAGE_LOCAL_PATH: 'storage.localPath',
  NESSIE_STORAGE_ENDPOINT: 'storage.endpoint',
  NESSIE_STORAGE_REGION: 'storage.region',
  NESSIE_STORAGE_FORCE_PATH_STYLE: 'storage.forcePathStyle',
  NESSIE_STORAGE_ACCESS_KEY_ID: 'storage.accessKeyId',
  NESSIE_STORAGE_SECRET_ACCESS_KEY: 'storage.secretAccessKey',
  NESSIE_STORAGE_PUBLIC_ENDPOINT: 'storage.publicEndpoint',
  NESSIE_STORAGE_PUBLIC_ASSET_URL: 'storage.publicAssetUrl',
  NESSIE_MAX_UPLOAD_BYTES: 'storage.maxUploadBytes',
  NESSIE_STORAGE_SIGNED_DOWNLOAD_MIN_BYTES: 'storage.signedDownloadMinBytes',
  NESSIE_QUEUE_PROVIDER: 'queue.provider',
  NESSIE_MODEL_PROVIDER: 'model.provider',
  NESSIE_MODEL_API_KEY: 'model.apiKey',
  NESSIE_MODEL_BASE_URL: 'model.baseUrl',
  NESSIE_MODEL_MAX_TOKENS: 'model.maxTokens',
  NESSIE_MODEL_NAME: 'model.modelName',
  NESSIE_MODEL_SERVICE_ID: 'model.serviceId',
  NESSIE_MODEL_BACKENDS: 'model.backends',
  NESSIE_MODEL_TEMPERATURE: 'model.temperature',
  NESSIE_LEDGER_IMAGE_PURPOSE_API_ID: 'model.imagePurposeApiId',
  NESSIE_EMBEDDING_PROVIDER: 'embedding.provider',
  NESSIE_EMBEDDING_API_KEY: 'embedding.apiKey',
  NESSIE_EMBEDDING_BASE_URL: 'embedding.baseUrl',
  NESSIE_EMBEDDING_MODEL: 'embedding.modelName',
  NESSIE_EMBEDDING_SERVICE_ID: 'embedding.serviceId',
  NESSIE_AGENT_STORE_REVIEW_MODEL: 'agentStore.reviewModel',
  NESSIE_API_HOST: 'api.host',
  NESSIE_API_PORT: 'api.port',
  NESSIE_API_TRUSTED_PROXY_HOPS: 'api.trustedProxyHops',
  NESSIE_API_TRUSTED_PROXY_PEERS: 'api.trustedProxyPeers',
  NESSIE_RATE_LIMIT_LOGIN_IP_MAX: 'api.rateLimit.loginIp.max',
  NESSIE_RATE_LIMIT_LOGIN_IP_WINDOW_MS: 'api.rateLimit.loginIp.windowMs',
  NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX: 'api.rateLimit.loginAccount.max',
  NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_MS: 'api.rateLimit.loginAccount.windowMs',
  NESSIE_RATE_LIMIT_REFRESH_IP_MAX: 'api.rateLimit.refreshIp.max',
  NESSIE_RATE_LIMIT_REFRESH_IP_WINDOW_MS: 'api.rateLimit.refreshIp.windowMs',
  NESSIE_RATE_LIMIT_REFRESH_ACCOUNT_MAX: 'api.rateLimit.refreshAccount.max',
  NESSIE_RATE_LIMIT_REFRESH_ACCOUNT_WINDOW_MS: 'api.rateLimit.refreshAccount.windowMs',
  NESSIE_RATE_LIMIT_BOOTSTRAP_IP_MAX: 'api.rateLimit.bootstrapIp.max',
  NESSIE_RATE_LIMIT_BOOTSTRAP_IP_WINDOW_MS: 'api.rateLimit.bootstrapIp.windowMs',
  NESSIE_RATE_LIMIT_MCP_OAUTH_IP_MAX: 'api.rateLimit.mcpOauthIp.max',
  NESSIE_RATE_LIMIT_MCP_OAUTH_IP_WINDOW_MS: 'api.rateLimit.mcpOauthIp.windowMs',
  NESSIE_RATE_LIMIT_MCP_SECRET_WRITE_IP_MAX: 'api.rateLimit.mcpSecretWriteIp.max',
  NESSIE_RATE_LIMIT_MCP_SECRET_WRITE_IP_WINDOW_MS: 'api.rateLimit.mcpSecretWriteIp.windowMs',
  NESSIE_RATE_LIMIT_MCP_SECRET_WRITE_ACCOUNT_MAX: 'api.rateLimit.mcpSecretWriteAccount.max',
  NESSIE_RATE_LIMIT_MCP_SECRET_WRITE_ACCOUNT_WINDOW_MS: 'api.rateLimit.mcpSecretWriteAccount.windowMs',
  NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_IP_MAX: 'api.rateLimit.executorDaemonIp.max',
  NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_IP_WINDOW_MS: 'api.rateLimit.executorDaemonIp.windowMs',
  NESSIE_RATE_LIMIT_LOCAL_INFERENCE_CHALLENGE_IP_MAX: 'api.rateLimit.localInferenceChallengeIp.max',
  NESSIE_RATE_LIMIT_LOCAL_INFERENCE_CHALLENGE_IP_WINDOW_MS: 'api.rateLimit.localInferenceChallengeIp.windowMs',
  NESSIE_RATE_LIMIT_STEP_UP_IP_MAX: 'api.rateLimit.stepUpIp.max',
  NESSIE_RATE_LIMIT_STEP_UP_IP_WINDOW_MS: 'api.rateLimit.stepUpIp.windowMs',
  NESSIE_RATE_LIMIT_STEP_UP_ACCOUNT_MAX: 'api.rateLimit.stepUpAccount.max',
  NESSIE_RATE_LIMIT_STEP_UP_ACCOUNT_WINDOW_MS: 'api.rateLimit.stepUpAccount.windowMs',
  NESSIE_RATE_LIMIT_SECRET_REVEAL_ACCOUNT_MAX: 'api.rateLimit.secretRevealAccount.max',
  NESSIE_RATE_LIMIT_SECRET_REVEAL_ACCOUNT_WINDOW_MS: 'api.rateLimit.secretRevealAccount.windowMs',
  NESSIE_RATE_LIMIT_SSO_AUTHORIZE_IP_MAX: 'api.rateLimit.ssoAuthorizeIp.max',
  NESSIE_RATE_LIMIT_SSO_AUTHORIZE_IP_WINDOW_MS: 'api.rateLimit.ssoAuthorizeIp.windowMs',
  NESSIE_RATE_LIMIT_THREAD_MESSAGE_IP_MAX: 'api.rateLimit.threadMessageIp.max',
  NESSIE_RATE_LIMIT_THREAD_MESSAGE_IP_WINDOW_MS: 'api.rateLimit.threadMessageIp.windowMs',
  NESSIE_RATE_LIMIT_MAILBOX_DISCOVER_IP_MAX: 'api.rateLimit.mailboxDiscoverIp.max',
  NESSIE_RATE_LIMIT_MAILBOX_DISCOVER_IP_WINDOW_MS: 'api.rateLimit.mailboxDiscoverIp.windowMs',
  NESSIE_RATE_LIMIT_AGENT_WRITE_IP_MAX: 'api.rateLimit.agentWriteIp.max',
  NESSIE_RATE_LIMIT_AGENT_WRITE_IP_WINDOW_MS: 'api.rateLimit.agentWriteIp.windowMs',
  NESSIE_RATE_LIMIT_AUTH_ME_IP_MAX: 'api.rateLimit.authMeIp.max',
  NESSIE_RATE_LIMIT_AUTH_ME_IP_WINDOW_MS: 'api.rateLimit.authMeIp.windowMs',
  NESSIE_RATE_LIMIT_LANDING_TEAMS_IP_MAX: 'api.rateLimit.landingTeamsIp.max',
  NESSIE_RATE_LIMIT_LANDING_TEAMS_IP_WINDOW_MS: 'api.rateLimit.landingTeamsIp.windowMs',
  NESSIE_RATE_LIMIT_HOSTS_TEAM_IP_MAX: 'api.rateLimit.hostsTeamIp.max',
  NESSIE_RATE_LIMIT_HOSTS_TEAM_IP_WINDOW_MS: 'api.rateLimit.hostsTeamIp.windowMs',
  NESSIE_RATE_LIMIT_TRIGGER_WEBHOOK_IP_MAX: 'api.rateLimit.triggerWebhookIp.max',
  NESSIE_RATE_LIMIT_TRIGGER_WEBHOOK_IP_WINDOW_MS: 'api.rateLimit.triggerWebhookIp.windowMs',
  NESSIE_RATE_LIMIT_COMMS_WEBHOOK_IP_MAX: 'api.rateLimit.commsWebhookIp.max',
  NESSIE_RATE_LIMIT_COMMS_WEBHOOK_IP_WINDOW_MS: 'api.rateLimit.commsWebhookIp.windowMs',
  NESSIE_RATE_LIMIT_BOARD_SOURCE_WEBHOOK_IP_MAX: 'api.rateLimit.boardSourceWebhookIp.max',
  NESSIE_RATE_LIMIT_BOARD_SOURCE_WEBHOOK_IP_WINDOW_MS: 'api.rateLimit.boardSourceWebhookIp.windowMs',
  NESSIE_RATE_LIMIT_CHANNEL_WEBHOOK_IP_MAX: 'api.rateLimit.channelWebhookIp.max',
  NESSIE_RATE_LIMIT_CHANNEL_WEBHOOK_IP_WINDOW_MS: 'api.rateLimit.channelWebhookIp.windowMs',
  NESSIE_RATE_LIMIT_CHANNEL_WEBHOOK_HOOK_MAX: 'api.rateLimit.channelWebhookHook.max',
  NESSIE_RATE_LIMIT_CHANNEL_WEBHOOK_HOOK_WINDOW_MS: 'api.rateLimit.channelWebhookHook.windowMs',
  NESSIE_RATE_LIMIT_AGENT_EMAIL_INBOUND_IP_MAX: 'api.rateLimit.agentEmailInboundIp.max',
  NESSIE_RATE_LIMIT_AGENT_EMAIL_INBOUND_IP_WINDOW_MS: 'api.rateLimit.agentEmailInboundIp.windowMs',
  NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_SESSION_IP_MAX: 'api.rateLimit.executorDaemonSessionIp.max',
  NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_SESSION_IP_WINDOW_MS: 'api.rateLimit.executorDaemonSessionIp.windowMs',
  NESSIE_RATE_LIMIT_EXECUTOR_ATTACHMENT_IP_MAX: 'api.rateLimit.executorAttachmentIp.max',
  NESSIE_RATE_LIMIT_EXECUTOR_ATTACHMENT_IP_WINDOW_MS: 'api.rateLimit.executorAttachmentIp.windowMs',
  NESSIE_RATE_LIMIT_EXECUTOR_SYNC_IP_MAX: 'api.rateLimit.executorSyncIp.max',
  NESSIE_RATE_LIMIT_EXECUTOR_SYNC_IP_WINDOW_MS: 'api.rateLimit.executorSyncIp.windowMs',
  NESSIE_RATE_LIMIT_EXECUTOR_SYNC_DOWNLOAD_IP_MAX: 'api.rateLimit.executorSyncDownloadIp.max',
  NESSIE_RATE_LIMIT_EXECUTOR_SYNC_DOWNLOAD_IP_WINDOW_MS: 'api.rateLimit.executorSyncDownloadIp.windowMs',
  NESSIE_RATE_LIMIT_EXECUTOR_SYNC_BYTES_IP_MAX: 'api.rateLimit.executorSyncBytesIp.max',
  NESSIE_RATE_LIMIT_EXECUTOR_SYNC_BYTES_IP_WINDOW_MS: 'api.rateLimit.executorSyncBytesIp.windowMs',
  NESSIE_RATE_LIMIT_PUBLIC_ROUTE_IP_MAX: 'api.rateLimit.publicRouteIp.max',
  NESSIE_RATE_LIMIT_PUBLIC_ROUTE_IP_WINDOW_MS: 'api.rateLimit.publicRouteIp.windowMs',
  NESSIE_RATE_LIMIT_AGENT_CLIENT_REGISTRATION_IP_MAX: 'api.rateLimit.agentClientRegistrationIp.max',
  NESSIE_RATE_LIMIT_AGENT_CLIENT_REGISTRATION_IP_WINDOW_MS: 'api.rateLimit.agentClientRegistrationIp.windowMs',
  NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_IP_MAX: 'api.rateLimit.subscriptionDeviceIp.max',
  NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_IP_WINDOW_MS: 'api.rateLimit.subscriptionDeviceIp.windowMs',
  NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_ACCOUNT_MAX: 'api.rateLimit.subscriptionDeviceAccount.max',
  NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_ACCOUNT_WINDOW_MS: 'api.rateLimit.subscriptionDeviceAccount.windowMs',
  NESSIE_RATE_LIMIT_VOICE_TRANSCRIPTION_IP_MAX: 'api.rateLimit.voiceTranscriptionIp.max',
  NESSIE_RATE_LIMIT_VOICE_TRANSCRIPTION_IP_WINDOW_MS: 'api.rateLimit.voiceTranscriptionIp.windowMs',
  NESSIE_RATE_LIMIT_VOICE_TRANSCRIPTION_ACCOUNT_MAX: 'api.rateLimit.voiceTranscriptionAccount.max',
  NESSIE_RATE_LIMIT_VOICE_TRANSCRIPTION_ACCOUNT_WINDOW_MS: 'api.rateLimit.voiceTranscriptionAccount.windowMs',
  NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_IP_MAX: 'api.rateLimit.telephoneVerificationIp.max',
  NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_IP_WINDOW_MS: 'api.rateLimit.telephoneVerificationIp.windowMs',
  NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_ACCOUNT_MAX: 'api.rateLimit.telephoneVerificationAccount.max',
  NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_ACCOUNT_WINDOW_MS: 'api.rateLimit.telephoneVerificationAccount.windowMs',
  NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_IP_MAX: 'api.rateLimit.newsletterSubscribeIp.max',
  NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_IP_WINDOW_MS: 'api.rateLimit.newsletterSubscribeIp.windowMs',
  NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_FORM_MAX: 'api.rateLimit.newsletterSubscribeForm.max',
  NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_FORM_WINDOW_MS: 'api.rateLimit.newsletterSubscribeForm.windowMs',
  NESSIE_RATE_LIMIT_NEWSLETTER_SIGNUP_ADDRESS_MAX: 'api.rateLimit.newsletterSignupAddress.max',
  NESSIE_RATE_LIMIT_NEWSLETTER_SIGNUP_ADDRESS_WINDOW_MS: 'api.rateLimit.newsletterSignupAddress.windowMs',
  NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_PLAIN_IP_MAX: 'api.rateLimit.newsletterSubscribePlainIp.max',
  NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_PLAIN_IP_WINDOW_MS: 'api.rateLimit.newsletterSubscribePlainIp.windowMs',
  NESSIE_RATE_LIMIT_NEWSLETTER_SIGNUP_ADDRESS_DAY_MAX: 'api.rateLimit.newsletterSignupAddressDay.max',
  NESSIE_RATE_LIMIT_NEWSLETTER_SIGNUP_ADDRESS_DAY_WINDOW_MS: 'api.rateLimit.newsletterSignupAddressDay.windowMs',
  NESSIE_RATE_LIMIT_NEWSLETTER_CHALLENGE_IP_MAX: 'api.rateLimit.newsletterChallengeIp.max',
  NESSIE_RATE_LIMIT_NEWSLETTER_CHALLENGE_IP_WINDOW_MS: 'api.rateLimit.newsletterChallengeIp.windowMs',
  NESSIE_RATE_LIMIT_CONTACT_SUBMIT_IP_MAX: 'api.rateLimit.contactSubmitIp.max',
  NESSIE_RATE_LIMIT_CONTACT_SUBMIT_IP_WINDOW_MS: 'api.rateLimit.contactSubmitIp.windowMs',
  NESSIE_RATE_LIMIT_CONTACT_SUBMIT_PLAIN_IP_MAX: 'api.rateLimit.contactSubmitPlainIp.max',
  NESSIE_RATE_LIMIT_CONTACT_SUBMIT_PLAIN_IP_WINDOW_MS: 'api.rateLimit.contactSubmitPlainIp.windowMs',
  NESSIE_RATE_LIMIT_CONTACT_SUBMIT_FORM_MAX: 'api.rateLimit.contactSubmitForm.max',
  NESSIE_RATE_LIMIT_CONTACT_SUBMIT_FORM_WINDOW_MS: 'api.rateLimit.contactSubmitForm.windowMs',
  NESSIE_RATE_LIMIT_CONTACT_MARKETING_ADDRESS_MAX: 'api.rateLimit.contactMarketingAddress.max',
  NESSIE_RATE_LIMIT_CONTACT_MARKETING_ADDRESS_WINDOW_MS: 'api.rateLimit.contactMarketingAddress.windowMs',
  NESSIE_RATE_LIMIT_CONTACT_MARKETING_ADDRESS_DAY_MAX: 'api.rateLimit.contactMarketingAddressDay.max',
  NESSIE_RATE_LIMIT_CONTACT_MARKETING_ADDRESS_DAY_WINDOW_MS: 'api.rateLimit.contactMarketingAddressDay.windowMs',
  NESSIE_RATE_LIMIT_CONTACT_CHALLENGE_IP_MAX: 'api.rateLimit.contactChallengeIp.max',
  NESSIE_RATE_LIMIT_CONTACT_CHALLENGE_IP_WINDOW_MS: 'api.rateLimit.contactChallengeIp.windowMs',
  NESSIE_RATE_LIMIT_SHARED_DOCUMENT_IP_MAX: 'api.rateLimit.sharedDocumentIp.max',
  NESSIE_RATE_LIMIT_SHARED_DOCUMENT_IP_WINDOW_MS: 'api.rateLimit.sharedDocumentIp.windowMs',
  NESSIE_RATE_LIMIT_SHARED_DOCUMENT_TOKEN_MAX: 'api.rateLimit.sharedDocumentToken.max',
  NESSIE_RATE_LIMIT_SHARED_DOCUMENT_TOKEN_WINDOW_MS: 'api.rateLimit.sharedDocumentToken.windowMs',
  NESSIE_API_PUBLIC_URL: 'api.publicUrl',
  NESSIE_GITHUB_TOKEN: 'github.token',
  NESSIE_GITHUB_OWNER: 'github.owner',
  NESSIE_GITHUB_REPO: 'github.repo',
  NESSIE_WEBPUSH_PUBLIC_KEY: 'webPush.publicKey',
  NESSIE_WEBPUSH_PRIVATE_KEY: 'webPush.privateKey',
  NESSIE_WEBPUSH_SUBJECT: 'webPush.subject',
  NESSIE_EMAIL_SES_REGION: 'email.sesRegion',
  NESSIE_EMAIL_SES_ACCESS_KEY_ID: 'email.accessKeyId',
  NESSIE_EMAIL_SES_SECRET_ACCESS_KEY: 'email.secretAccessKey',
  NESSIE_EMAIL_DOMAIN: 'email.domain',
  NESSIE_EMAIL_INBOUND_S3_BUCKET: 'email.inboundBucket',
  NESSIE_EMAIL_INBOUND_S3_PREFIX: 'email.inboundPrefix',
  NESSIE_EMAIL_SNS_TOPIC_ARN: 'email.snsTopicArn',
  NESSIE_EMAIL_CONFIGURATION_SET: 'email.configurationSet',
  NESSIE_EMAIL_INBOUND_RETENTION_DAYS: 'email.inboundRetentionDays',
  NESSIE_EMAIL_CUSTOM_DOMAINS: 'email.customDomains',
  NESSIE_AGENT_MAIL_MAX_SENDS_PER_HOUR: 'email.maxSendsPerHour',
  NESSIE_AUTOMATIC_MEMBERSHIP_ENABLED: 'automaticMembership.enabled',
  NESSIE_AGENT_MAIL_MAX_INBOUND_BYTES: 'email.maxInboundBytes',
  ...TEAM_DATA_ENV_MAP,
} as const

export type LoadConfigOptions = {
  argv?: string[]
  configPath?: string
  cwd?: string
  env?: NodeJS.ProcessEnv
}

type JsonObject = Record<string, unknown>

// Local Postgres default. Derives the role from the environment (same precedence
// libpq/psql use) instead of hard-coding a single developer's username, and
// targets the canonical local database `nessie`. Overridden by DATABASE_URL /
// NESSIE_DB_URL whenever they are set.
const localPostgresUser = (): string =>
  process.env['PGUSER']
  ?? process.env['USER']
  ?? process.env['LOGNAME']
  ?? process.env['USERNAME']
  ?? 'postgres'

/**
 * Where the filesystem storage backend keeps uploaded bytes in local mode.
 *
 * Absolute, and outside the checkout, for the same two reasons the local
 * database is a named Docker volume (docs/standards/local-state.md):
 *
 * 1. It must not be deleted by `git worktree remove`. `.nessie/storage`
 *    resolved against the working directory, so the store lived inside
 *    whichever tree started the API — and every working tree is temporary.
 * 2. It must be SHARED. Every tree talks to one local Postgres, so a row
 *    written from one checkout names bytes that every other checkout has to
 *    be able to read. A per-tree store meant an agent's canonical Markdown
 *    read back as "Markdown attachment bytes not found" from anywhere else.
 *
 * Local mode only: `FILESYSTEM_STORAGE` is a local-only capability, and every
 * other mode runs object storage. `NESSIE_STORAGE_LOCAL_PATH` overrides it.
 */
const LOCAL_STORAGE_PATH = join(homedir(), '.nessie', 'storage')

const DEFAULT_LOCAL_DATABASE_URL =
  `postgresql://${encodeURIComponent(localPostgresUser())}`
  + `@${process.env['PGHOST'] ?? 'localhost'}:${process.env['PGPORT'] ?? '5432'}/nessie`

const DEFAULT_CONFIG: NessieConfig = {
  mode: 'local',
  integrations: { deepCrmMcpUrl: DEFAULT_DEEPCRM_MCP_URL, slackPostingEnabled: false },
  shutdownTimeoutMs: 25_000,
  slowRequestMs: 500,
  auth: {
    providers: [],
    autoRedirectToSso: false,
    tokenTtlSeconds: 30 * 60,
    refreshTokenTtlSeconds: 30 * 24 * 60 * 60,
  },
  encryption: {
    keys: {},
  },
  database: {
    url: DEFAULT_LOCAL_DATABASE_URL,
    poolMin: 2,
    poolMax: 10,
    slowQueryMs: 250,
  },
  storage: {
    provider: 'filesystem',
    localPath: LOCAL_STORAGE_PATH,
    maxUploadBytes: 5 * 1024 * 1024 * 1024,
    signedDownloadMinBytes: 8 * 1024 * 1024,
  },
  queue: {
    provider: 'local',
  },
  model: {
    provider: 'openai',
    maxTokens: 2048,
    temperature: 0.2,
    backends: [],
  },
  embedding: {},
  agentStore: { reviewModel: { ...DEFAULT_AGENT_STORE_REVIEW_MODEL } },
  api: {
    host: '0.0.0.0',
    port: 5454,
    trustedProxyHops: 0,
    rateLimit: {
      loginIp: { max: 10, windowMs: 10 * 60_000 },
      loginAccount: { max: 5, windowMs: 10 * 60_000 },
      refreshIp: { max: 30, windowMs: 10 * 60_000 },
      refreshAccount: { max: 20, windowMs: 10 * 60_000 },
      bootstrapIp: { max: 10, windowMs: 10 * 60_000 },
      mcpOauthIp: { max: 20, windowMs: 10 * 60_000 },
      mcpSecretWriteIp: { max: 20, windowMs: 10 * 60_000 },
      mcpSecretWriteAccount: { max: 10, windowMs: 10 * 60_000 },
      executorDaemonIp: { max: 60, windowMs: 10 * 60_000 },
      localInferenceChallengeIp: { max: 600, windowMs: 10 * 60_000 },
      stepUpIp: { max: 10, windowMs: 10 * 60_000 },
      stepUpAccount: { max: 5, windowMs: 10 * 60_000 },
      secretRevealAccount: { max: 30, windowMs: 10 * 60_000 },
      agentClientRegistrationIp: { max: 60, windowMs: 10 * 60_000 },
      subscriptionDeviceIp: { max: 240, windowMs: 10 * 60_000 },
      subscriptionDeviceAccount: { max: 120, windowMs: 10 * 60_000 },
      voiceTranscriptionIp: { max: 90, windowMs: 10 * 60_000 },
      voiceTranscriptionAccount: { max: 60, windowMs: 10 * 60_000 },
      telephoneVerificationIp: { max: 30, windowMs: 15 * 60_000 },
      telephoneVerificationAccount: { max: 5, windowMs: 15 * 60_000 },
      newsletterSubscribeIp: { max: 20, windowMs: 60_000 },
      newsletterSubscribeForm: { max: 600, windowMs: 60 * 60_000 },
      newsletterSignupAddress: { max: 1, windowMs: 5 * 60_000 },
      newsletterSubscribePlainIp: { max: 5, windowMs: 60_000 },
      newsletterSignupAddressDay: { max: 5, windowMs: 24 * 60 * 60_000 },
      newsletterChallengeIp: { max: 60, windowMs: 60_000 },
      contactSubmitIp: { max: 20, windowMs: 60_000 },
      contactSubmitPlainIp: { max: 5, windowMs: 60_000 },
      contactSubmitForm: { max: 600, windowMs: 60 * 60_000 },
      contactMarketingAddress: { max: 1, windowMs: 5 * 60_000 },
      contactMarketingAddressDay: { max: 5, windowMs: 24 * 60 * 60_000 },
      contactChallengeIp: { max: 60, windowMs: 60_000 },
      sharedDocumentIp: { max: 300, windowMs: 60_000 },
      sharedDocumentToken: { max: 1_200, windowMs: 60_000 },
      ssoAuthorizeIp: { max: 20, windowMs: 10 * 60_000 },
      threadMessageIp: { max: 60, windowMs: 60_000 },
      mailboxDiscoverIp: { max: 30, windowMs: 60_000 },
      agentWriteIp: { max: 60, windowMs: 60_000 },
      authMeIp: { max: 600, windowMs: 60_000 },
      landingTeamsIp: { max: 120, windowMs: 60_000 },
      hostsTeamIp: { max: 60, windowMs: 60_000 },
      triggerWebhookIp: { max: 120, windowMs: 60_000 },
      commsWebhookIp: { max: 600, windowMs: 60_000 },
      boardSourceWebhookIp: { max: 600, windowMs: 60_000 },
      channelWebhookIp: { max: 600, windowMs: 60_000 },
      channelWebhookHook: { max: 60, windowMs: 60_000 },
      agentEmailInboundIp: { max: 600, windowMs: 60_000 },
      executorDaemonSessionIp: { max: 6_000, windowMs: 60_000 },
      executorAttachmentIp: { max: 120, windowMs: 60_000 },
      executorSyncIp: { max: 300, windowMs: 60_000 },
      executorSyncDownloadIp: { max: 1_200, windowMs: 60_000 },
      executorSyncBytesIp: { max: 120, windowMs: 60_000 },
      publicRouteIp: { max: 1_200, windowMs: 60_000 },
    },
    landingOrigins: [],
    mcpAliasOrigins: [],
  },
  github: {
    owner: 'UnlikeOtherAI',
    repo: 'Nessie',
  },
  webPush: {},
  email: {
    inboundPrefix: '',
    inboundRetentionDays: 30,
    customDomains: false,
    maxSendsPerHour: 30,
    maxInboundBytes: 25 * 1024 * 1024,
  },
  automaticMembership: {
    enabled: false,
  },
  teamData: DEFAULT_TEAM_DATA_CONFIG,
  execution: {
    gcloudAllowedProjects: [],
    gcloudAllowedServiceAccounts: [],
  },
}

const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const coerceScalar = (path: string, value: string): boolean | number | string => {
  // Key labels and key material are opaque strings, including labels such as "001".
  if (path.startsWith('encryption.')) return value

  if (value === 'true') {
    return true
  }

  if (value === 'false') {
    return false
  }

  if (value !== '' && !Number.isNaN(Number(value))) {
    return Number(value)
  }

  return value
}

const setByPath = (target: JsonObject, path: string, value: unknown): void => {
  const segments = path.split('.')
  let current = target

  for (const segment of segments.slice(0, -1)) {
    const existing = current[segment]
    if (!isJsonObject(existing)) {
      current[segment] = {}
    }
    current = current[segment] as JsonObject
  }

  const lastSegment = segments.at(-1)
  if (!lastSegment) {
    return
  }

  current[lastSegment] = value
}

const mergeObjects = (base: JsonObject, override: JsonObject): JsonObject => {
  const result: JsonObject = { ...base }

  for (const [key, value] of Object.entries(override)) {
    const existing = result[key]

    if (isJsonObject(existing) && isJsonObject(value)) {
      result[key] = mergeObjects(existing, value)
      continue
    }

    result[key] = value
  }

  return result
}

const loadConfigFile = (cwd: string, configPath?: string): JsonObject => {
  const candidate = resolve(cwd, configPath ?? 'nessie.config.json')
  if (!existsSync(candidate)) {
    return {}
  }

  const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as unknown
  if (!isJsonObject(parsed)) {
    throw new Error(`Config file must contain a JSON object: ${candidate}`)
  }

  return parsed
}

const loadEnvOverrides = (env: NodeJS.ProcessEnv): JsonObject => {
  const overrides: JsonObject = {}

  for (const [envKey, configPath] of Object.entries(ConfigEnvMap)) {
    const value = env[envKey]
    // An explicitly emptied variable (`DATABASE_URL= pnpm test` unsets the
    // database for a run) means "no override", not the empty string — only
    // `undefined` marks a variable unset, and an empty string would fail the
    // schema's `min(1)` checks and crash every process that loads config.
    if (value !== undefined && value !== '') {
      setByPath(overrides, configPath, coerceScalar(configPath, value))
    }
  }

  // A JSON object keeps a versioned key-ring usable in ordinary secret
  // injectors without inventing an unbounded set of environment variable
  // names. It is parsed here, before the schema validates key versions and
  // root lengths. The value is never logged or reflected in diagnostics.
  const keyRing = parseEncryptionKeyRingEnv(env.NESSIE_ENCRYPTION_KEY_RING)
  if (keyRing) setByPath(overrides, 'encryption.keys', keyRing)
  applyTeamDataEnv(env, (path, value) => setByPath(overrides, path, value))

  if (
    (env.NESSIE_DB_URL === undefined || env.NESSIE_DB_URL === '') &&
    env.DATABASE_URL !== undefined &&
    env.DATABASE_URL !== ''
  ) {
    setByPath(overrides, 'database.url', env.DATABASE_URL)
  }

  // Container runtimes that pick the port for you (Cloud Run, Heroku, Fly)
  // inject `PORT` and nothing else. Accept it as a *lower-precedence* fallback:
  // an explicit `NESSIE_API_PORT` is a deliberate operator choice and still
  // wins, so pinning the production container's internal port keeps working
  // even where the platform also sets `PORT`.
  if (
    (env.NESSIE_API_PORT === undefined || env.NESSIE_API_PORT === '') &&
    env.PORT !== undefined &&
    env.PORT !== ''
  ) {
    setByPath(overrides, 'api.port', coerceScalar('api.port', env.PORT))
  }

  const firstNonEmpty = (...values: Array<string | undefined>): string | undefined =>
    values.find((value) => value !== undefined && value !== '')

  const modelProvider =
    firstNonEmpty(env.NESSIE_MODEL_PROVIDER, env.LLM_PROVIDER) ??
    (env.KIMI_API_KEY !== undefined
      ? 'kimi'
      : env.DEEPSEEK_API_KEY !== undefined
          ? 'deepseek'
        : env.OPENAI_CHAT_API_KEY !== undefined || env.OPENAI_API_KEY !== undefined
          ? 'openai'
          : undefined)

  if (modelProvider !== undefined) {
    setByPath(overrides, 'model.provider', modelProvider)
  }

  const modelName = firstNonEmpty(env.NESSIE_MODEL_NAME)
  if (modelName !== undefined) {
    setByPath(overrides, 'model.modelName', modelName)
  }

  const modelApiKey =
    firstNonEmpty(env.NESSIE_MODEL_API_KEY) ??
    (modelProvider === 'kimi'
      ? env.KIMI_API_KEY
      : modelProvider === 'deepseek'
          ? env.DEEPSEEK_API_KEY
        : modelProvider === 'openai'
          ? env.OPENAI_CHAT_API_KEY ?? env.OPENAI_API_KEY
          : undefined)

  if (modelApiKey !== undefined) {
    setByPath(overrides, 'model.apiKey', modelApiKey)
  }

  // Parse comma-separated NESSIE_MODEL_BACKENDS into a string[] for model.backends
  if (env.NESSIE_MODEL_BACKENDS !== undefined) {
    const raw = env.NESSIE_MODEL_BACKENDS
    const parsed = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setByPath(overrides, 'model.backends', parsed)
  }

  if (env.NESSIE_GCLOUD_ALLOWED_PROJECTS !== undefined) {
    const parsed = env.NESSIE_GCLOUD_ALLOWED_PROJECTS
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setByPath(overrides, 'execution.gcloudAllowedProjects', parsed)
  }
  if (env.NESSIE_GCLOUD_ALLOWED_SERVICE_ACCOUNTS !== undefined) {
    const parsed = env.NESSIE_GCLOUD_ALLOWED_SERVICE_ACCOUNTS
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    setByPath(overrides, 'execution.gcloudAllowedServiceAccounts', parsed)
  }

  return overrides
}

const loadCliOverrides = (argv: string[]): JsonObject => {
  const overrides: JsonObject = {}

  for (const arg of argv) {
    if (!arg.startsWith('--')) {
      continue
    }

    const equalsIndex = arg.indexOf('=')
    if (equalsIndex <= 2) {
      continue
    }

    const path = arg.slice(2, equalsIndex)
    const value = arg.slice(equalsIndex + 1)
    setByPath(overrides, path, coerceScalar(path, value))
  }

  return overrides
}

export const deriveRuntimeCapabilities = (config: NessieConfig): RuntimeCapabilities =>
  RuntimeCapabilitiesSchema.parse({
    hasObjectStorage: config.storage.provider !== 'filesystem',
    hasExternalAuth: config.auth.providers.some(
      (provider) => provider.enabled && provider.type !== 'local-bootstrap',
    ),
    hasModelProvider: Boolean(config.model.apiKey),
  })

export const loadConfig = (options: LoadConfigOptions = {}): NessieConfig => {
  const cwd = options.cwd ?? process.cwd()
  const env = options.env ?? process.env
  const argv = options.argv ?? process.argv.slice(2)
  const configPath = options.configPath ?? env.NESSIE_CONFIG_PATH

  const merged = mergeObjects(
    mergeObjects(
      mergeObjects(DEFAULT_CONFIG as JsonObject, loadConfigFile(cwd, configPath)),
      loadEnvOverrides(env),
    ),
    loadCliOverrides(argv),
  )
  // A list, so it cannot ride the scalar env map. Parsed strictly here so a
  // malformed entry refuses to start rather than silently never matching.
  if (env.NESSIE_LANDING_ORIGIN !== undefined) {
    setByPath(merged, 'api.landingOrigins', parseOriginAllowlist(env.NESSIE_LANDING_ORIGIN, 'NESSIE_LANDING_ORIGIN'))
  }
  if (env.NESSIE_MCP_ALIAS_ORIGINS !== undefined) {
    setByPath(merged, 'api.mcpAliasOrigins',
      parseOriginAllowlist(env.NESSIE_MCP_ALIAS_ORIGINS, 'NESSIE_MCP_ALIAS_ORIGINS'))
  }

  const config = NessieConfigSchema.parse(merged)

  // Invariant 7 (docs/standards/horizontal-scaling/overview.md). This is the one
  // single-host capability that is configuration, and both the API and the
  // worker load config before they do anything else, so this is the earliest
  // point at which either can refuse it.
  if (config.storage.provider === 'filesystem') {
    assertLocalOnlyCapability(config.mode, FILESYSTEM_STORAGE)
  }

  return config
}

let gateMode: NessieMode | undefined

/**
 * The mode the single-host gates in `local-only.ts` ask about, resolved once
 * per process.
 *
 * `loadConfig` is deliberately not memoised — it re-reads `nessie.config.json`
 * off disk, walks the whole env map and re-runs the entire `NessieConfigSchema`
 * parse on every call — and the gates sit on the run's hot path: one call per
 * builtin tool dispatch, one per execution-environment probe and provision.
 * They must not pay that each time. Caching also makes the answer stable: a
 * process cannot decide halfway through a run that it is a different kind of
 * deployment than it was a moment earlier.
 *
 * The mode is fixed for the life of a container — it comes from the environment
 * the container was started with — so there is nothing to invalidate.
 */
export const localOnlyGateMode = (): NessieMode => (gateMode ??= loadConfig().mode)
