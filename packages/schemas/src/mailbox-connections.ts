import { z } from 'zod'
import { UserRecordSchema } from './directory-records.js'

/**
 * API contracts for SMTP/IMAP mailbox connections — agent email Model A.
 * See docs/plans/2026-09-02-agent-email.md §2.2.
 */

export const MailboxTransportSecuritySchema = z.enum(['tls', 'starttls'])
export type MailboxTransportSecurity = z.infer<typeof MailboxTransportSecuritySchema>

export const MailboxConnectionScopeSchema = z.enum(['user', 'team'])
export type MailboxConnectionScope = z.infer<typeof MailboxConnectionScopeSchema>

export const MailboxConnectionStatusSchema = z.enum([
  'active',
  'needs_reauthorization',
  'disabled',
])
export type MailboxConnectionStatus = z.infer<typeof MailboxConnectionStatusSchema>

/**
 * What a browser is allowed to see. Deliberately carries no credential field of
 * any kind — the password lives in a separate table that no read behind this
 * shape joins, so there is nothing here to forget to strip.
 */
export const MailboxConnectionRecordSchema = z.object({
  id: z.string().uuid(),
  scope: MailboxConnectionScopeSchema,
  ownerUserId: z.string().uuid().nullable(),
  teamId: z.string().uuid().nullable(),
  label: z.string(),
  address: z.string(),
  imapHost: z.string(),
  imapPort: z.number().int(),
  imapSecurity: MailboxTransportSecuritySchema,
  smtpHost: z.string(),
  smtpPort: z.number().int(),
  smtpSecurity: MailboxTransportSecuritySchema,
  username: z.string(),
  status: MailboxConnectionStatusSchema,
  statusReason: z.string().nullable(),
  lastVerifiedAt: z.string().nullable(),
  createdByUserId: z.string().uuid().nullable(),
  /** Agents holding an access row for this mailbox. */
  agentIds: z.array(z.string().uuid()),
})
export type MailboxConnectionRecord = z.infer<typeof MailboxConnectionRecordSchema>

/**
 * What an edit form opens on. `canChangeServers` covers the mail servers, their
 * ports and transport. Both flags are false for a channel manager of a shared
 * team mailbox who is not an owner or admin: they may rename it and give it a
 * new password, and may not point it at other servers or another username,
 * which sharing proved for this address. A Clients-only address signs in as
 * itself, so its username is fixed, and on a registered provider its servers
 * are that provider's. The agents allowed to use the mailbox are not part of
 * this read.
 */
export const EditableMailboxConnectionSchema = MailboxConnectionRecordSchema.omit({ agentIds: true }).extend({
  canChangeServers: z.boolean(),
  canChangeUsername: z.boolean(),
  /** An address a member connected for Clients, which is why its sign-in is held to itself. */
  clientsOnly: z.boolean(),
})
export type EditableMailboxConnection = z.infer<typeof EditableMailboxConnectionSchema>

const hostname = z.string().min(1).max(253)
const port = z.number().int().min(1).max(65_535)

/**
 * Connecting a mailbox, with everything the person has not told us left out.
 *
 * Every server field is optional, and that is the contract rather than
 * leniency: the caller sends what it knows and the server resolves the rest by
 * trying the standard endpoints with the credential in hand. A field that *is*
 * present is an instruction and is used exactly as given — the resolution never
 * second-guesses a stated setting, which is what makes the advanced form a real
 * override rather than another suggestion.
 *
 * So one route serves every step of the form: address and password alone, plus
 * a single `server` hostname, plus one leg's port after that leg failed, and
 * finally every field spelled out.
 */
export const CreateMailboxConnectionBodySchema = z.object({
  scope: MailboxConnectionScopeSchema,
  clientsOnly: z.literal(true).optional(),
  teamId: z.string().uuid().nullish(),
  label: z.string().min(1).max(120),
  address: z.string().min(3).max(320),
  /** Defaults to the address, which is what almost every provider expects. */
  username: z.string().min(1).max(320).optional(),
  /** Submitted once and sealed; never returned by any read. */
  password: z.string().min(1).max(1024),
  /** One hostname for both legs. A leg's own host wins over it. */
  server: hostname.optional(),
  imapHost: hostname.optional(),
  imapPort: port.optional(),
  imapSecurity: MailboxTransportSecuritySchema.optional(),
  smtpHost: hostname.optional(),
  smtpPort: port.optional(),
  smtpSecurity: MailboxTransportSecuritySchema.optional(),
})
export type CreateMailboxConnectionBody = z.infer<typeof CreateMailboxConnectionBodySchema>

/**
 * Editing a connected mailbox in place. The address is the mailbox's identity
 * and is never changed here; everything else a person gave when connecting can
 * be. A field left out keeps its stored value, so a rename sends `label` alone.
 * Any sign-in or server field makes the server prove the new settings, with the
 * new password or the stored one, before anything is saved. A mail server
 * moved to another host needs `password`: a stored password is only ever sent
 * to the hosts it was proved on.
 */
export const UpdateMailboxConnectionBodySchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  username: z.string().trim().min(1).max(320).optional(),
  /** Submitted once and sealed; absent keeps the stored password. */
  password: z.string().min(1).max(1024).optional(),
  imapHost: hostname.optional(),
  imapPort: port.optional(),
  imapSecurity: MailboxTransportSecuritySchema.optional(),
  smtpHost: hostname.optional(),
  smtpPort: port.optional(),
  smtpSecurity: MailboxTransportSecuritySchema.optional(),
}).strict().refine((body) => Object.values(body).some((value) => value !== undefined), 'Nothing to change')
export type UpdateMailboxConnectionBody = z.infer<typeof UpdateMailboxConnectionBodySchema>

/**
 * What a program may change. It carries no password, which a person types into
 * Nessie, and therefore no mail server either: moving a mailbox to another host
 * sends its password there, so that step needs the password typed afresh.
 */
export const UpdateMailboxConnectionProgramInputSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  username: z.string().trim().min(1).max(320).optional(),
  imapPort: port.optional(),
  imapSecurity: MailboxTransportSecuritySchema.optional(),
  smtpPort: port.optional(),
  smtpSecurity: MailboxTransportSecuritySchema.optional(),
}).strict()

/**
 * Why one leg produced no endpoint. `insecure` means we reached a server and
 * refused the session, which is a different thing from never finding one.
 */
export const MailboxLegFailureSchema = z.enum([
  'credential_rejected',
  'insecure',
  'unreachable',
  'no_candidate',
])
export type MailboxLegFailure = z.infer<typeof MailboxLegFailureSchema>

/**
 * One leg's outcome. `host` is the last candidate tried, so a message can name
 * the server it could not reach; it is always either a hostname the person
 * typed or one derived from their own address domain, never anything new.
 */
export const MailboxLegDiagnosisSchema = z.object({
  ok: z.boolean(),
  failure: MailboxLegFailureSchema.optional(),
  host: z.string().max(253).optional(),
  port: port.optional(),
})
export type MailboxLegDiagnosis = z.infer<typeof MailboxLegDiagnosisSchema>

/**
 * The `details` on a refused connect. It is what lets the form ask for exactly
 * the settings that are still missing — one leg's port rather than ten fields —
 * instead of sending everybody to the advanced screen on any failure.
 */
export const MailboxConnectionDiagnosisSchema = z.object({
  imap: MailboxLegDiagnosisSchema,
  smtp: MailboxLegDiagnosisSchema,
})
export type MailboxConnectionDiagnosis = z.infer<typeof MailboxConnectionDiagnosisSchema>

export const SetMailboxAgentAccessBodySchema = z.object({
  agentId: z.string().uuid(),
  allowed: z.boolean(),
})
export type SetMailboxAgentAccessBody = z.infer<typeof SetMailboxAgentAccessBodySchema>

/**
 * Address-first mailbox discovery contracts. Provider family deliberately says
 * who operates the account; connector type says how Nessie would reach it.
 * Keeping them separate prevents a domain classification from becoming an
 * authority to send a password to a guessed protocol endpoint.
 */
export const MailboxProviderFamilySchema = z.enum([
  'apple',
  'fastmail',
  'google',
  'microsoft',
  'yahoo',
  'zoho',
  'generic',
  'unknown',
])
export type MailboxProviderFamily = z.infer<typeof MailboxProviderFamilySchema>

export const MailboxAuthenticationStrategySchema = z.enum([
  'apple_authorization',
  'app_password',
  'oauth2',
  'password',
  'manual',
])
export type MailboxAuthenticationStrategy = z.infer<typeof MailboxAuthenticationStrategySchema>

export const MailboxConnectorTypeSchema = z.enum([
  'apple_mail',
  'gmail_api',
  'imap_smtp',
  'jmap',
  'microsoft_graph',
  'manual',
])
export type MailboxConnectorType = z.infer<typeof MailboxConnectorTypeSchema>

export const MailboxDiscoveryEvidenceSourceSchema = z.enum([
  'autoconfig',
  'autodiscover_srv',
  'capability_probe',
  'ispdb',
  'jmap_session',
  'jmap_srv',
  'mx_fingerprint',
  'provider_registry',
  'mail_srv',
  'conflict',
])
export type MailboxDiscoveryEvidenceSource = z.infer<typeof MailboxDiscoveryEvidenceSourceSchema>

/** A deliberately sanitised explanation: never a hostname, URL, or probe error. */
export const MailboxDiscoveryEvidenceSchema = z.object({
  source: MailboxDiscoveryEvidenceSourceSchema,
  provider: MailboxProviderFamilySchema.optional(),
  score: z.number().int().min(-100).max(100),
  trustedForCredentials: z.boolean(),
})
export type MailboxDiscoveryEvidence = z.infer<typeof MailboxDiscoveryEvidenceSchema>

const DiscoveredMailboxEndpointSchema = z.object({
  host: hostname,
  port,
  security: MailboxTransportSecuritySchema,
})

export const TrustedMailboxImapSmtpConfigSchema = z.object({
  imap: DiscoveredMailboxEndpointSchema,
  smtp: DiscoveredMailboxEndpointSchema,
  /** Structural only — never a provider-supplied username template. */
  username: z.enum(['email_address', 'local_part']),
})
export type TrustedMailboxImapSmtpConfig = z.infer<typeof TrustedMailboxImapSmtpConfigSchema>

export const MailboxConnectorRecommendationSchema = z.object({
  type: MailboxConnectorTypeSchema,
  /** A recognised protocol is not necessarily installed in this deployment. */
  available: z.boolean(),
  unavailableReason: z.enum(['not_configured', 'not_supported']).nullable(),
})
export type MailboxConnectorRecommendation = z.infer<typeof MailboxConnectorRecommendationSchema>

export const MailboxDiscoveryAuthenticationSchema = z.object({
  strategy: MailboxAuthenticationStrategySchema,
  /** OAuth/Apple availability is explicit rather than inferred from a domain. */
  available: z.boolean(),
  unavailableReason: z.enum(['not_configured', 'not_supported']).nullable(),
})
export type MailboxDiscoveryAuthentication = z.infer<typeof MailboxDiscoveryAuthenticationSchema>

export const DiscoverMailboxConnectionBodySchema = z.object({
  email: z.string().min(3).max(320),
  /** Optional only because personal discovery is the address-first default. */
  scope: MailboxConnectionScopeSchema.optional(),
  teamId: z.string().uuid().optional(),
}).strict()
export type DiscoverMailboxConnectionBody = z.infer<typeof DiscoverMailboxConnectionBodySchema>

export const MailboxDiscoveryExistingConnectionSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(['comms_connection', 'mailbox_connection']),
  /** Present for a Model A mailbox so the correct existing card can open. */
  scope: MailboxConnectionScopeSchema.optional(),
  /**
   * An address this person connected for Clients only. It is not their private
   * mailbox yet, and they can take it as one without typing its password again.
   */
  adoptable: z.literal(true).optional(),
})
export type MailboxDiscoveryExistingConnection = z.infer<typeof MailboxDiscoveryExistingConnectionSchema>

export const MailboxDiscoveryResultSchema = z.object({
  /** Original local part; domain is ASCII/IDNA canonicalised by discovery. */
  email: z.string().min(3).max(320),
  domain: z.string().min(1).max(253),
  provider: MailboxProviderFamilySchema,
  configurationConfidence: z.number().min(0).max(1),
  credentialDestinationTrust: z.number().min(0).max(1),
  evidence: z.array(MailboxDiscoveryEvidenceSchema).max(16),
  authentication: MailboxDiscoveryAuthenticationSchema,
  preferredConnector: MailboxConnectorRecommendationSchema,
  fallbackConnectors: z.array(MailboxConnectorRecommendationSchema).max(4),
  trustedImapSmtp: TrustedMailboxImapSmtpConfigSchema.optional(),
  /** Only connections the current caller is entitled to see are ever supplied. */
  existingConnection: MailboxDiscoveryExistingConnectionSchema.optional(),
  ui: z.object({
    providerName: z.string().min(1).max(80),
    providerIcon: z.enum(['apple', 'fastmail', 'generic', 'google', 'microsoft', 'yahoo', 'zoho']),
    /** A reviewed protocol fallback exists but must remain an explicit escape hatch. */
    requiresAdvancedSettings: z.boolean(),
    requiresManualSettings: z.boolean(),
    requiresProviderConfirmation: z.boolean(),
  }),
})
export type MailboxDiscoveryResult = z.infer<typeof MailboxDiscoveryResultSchema>

/** Direct ownership change within the selected team; no invitation is created. */
export const TransferPrivateMailboxBodySchema = z.object({
  recipientUserId: z.string().uuid(),
}).strict()
export type TransferPrivateMailboxBody = z.infer<typeof TransferPrivateMailboxBodySchema>

export const MailboxTransferRecipientsSchema = z.object({ users: UserRecordSchema.array() })
export type MailboxTransferRecipients = z.infer<typeof MailboxTransferRecipientsSchema>
export const MailboxTransferResultSchema = z.object({ transferred: z.literal(true) })
