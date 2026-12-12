/**
 * The one WhatsApp template route: AWS End User Messaging Social
 * (docs/standards/outreach.md → "WhatsApp approval"). The routes and the poll
 * take this port, so tests answer for the provider and nothing in them can
 * reach AWS.
 */

/** Meta's template shape, as the provider is given it. */
export type WhatsAppTemplateDefinition = {
  name: string
  /** Meta's language code: `cs`, `de`, `en_GB`. */
  language: string
  category: 'AUTHENTICATION' | 'MARKETING' | 'UTILITY'
  components: Array<{ type: 'BODY'; text: string; example?: { body_text: string[][] } }>
}

export type WhatsAppTemplateClient = {
  /** The business account a WhatsApp channel's number belongs to. */
  accountFor: (phoneNumberId: string) => Promise<string>
  create: (input: { accountId: string; definition: WhatsAppTemplateDefinition }) =>
  Promise<{ templateId: string; status: string | null }>
  read: (input: { accountId: string; templateId: string }) => Promise<{ status: string; reason: string | null }>
  /** Confirms the topic's subscription to the events route; called only for a verified envelope. */
  confirmSubscription: (token: string) => Promise<void>
}

export type WhatsAppTemplateRuntime = {
  client: WhatsAppTemplateClient
  /** The SNS topic the provider publishes WhatsApp events to; any other topic is not ours. */
  topicArn: string
}

export type WhatsAppTemplateConfig = {
  region: string
  topicArn: string
  credentials?: { accessKeyId: string; secretAccessKey: string }
}

const VARIABLES = {
  accessKeyId: 'NESSIE_WHATSAPP_AWS_ACCESS_KEY_ID',
  region: 'NESSIE_WHATSAPP_AWS_REGION',
  secretAccessKey: 'NESSIE_WHATSAPP_AWS_SECRET_ACCESS_KEY',
  topicArn: 'NESSIE_WHATSAPP_SNS_TOPIC_ARN',
} as const

/**
 * The deployment's WhatsApp configuration. The region and the topic are both
 * needed; the access key pair is optional (the AWS default chain otherwise)
 * but is all or nothing. Something but not everything is reported by name,
 * never by value, and leaves WhatsApp off, exactly as nothing does.
 */
export const readWhatsAppTemplateConfig = (env: Record<string, string | undefined>):
| { status: 'configured'; config: WhatsAppTemplateConfig }
| { status: 'partial'; missing: string[] }
| { status: 'off' } => {
  const value = (name: string) => env[name]?.trim() || undefined
  const region = value(VARIABLES.region)
  const topicArn = value(VARIABLES.topicArn)
  const accessKeyId = value(VARIABLES.accessKeyId)
  const secretAccessKey = value(VARIABLES.secretAccessKey)
  if (!region && !topicArn && !accessKeyId && !secretAccessKey) return { status: 'off' }
  const halfKey = Boolean(accessKeyId) !== Boolean(secretAccessKey)
  const missing = [
    ...(region ? [] : [VARIABLES.region]),
    ...(topicArn?.startsWith('arn:') ? [] : [VARIABLES.topicArn]),
    ...(halfKey ? [accessKeyId ? VARIABLES.secretAccessKey : VARIABLES.accessKeyId] : []),
  ]
  if (missing.length > 0 || !region || !topicArn) return { missing, status: 'partial' }
  return { config: { region, topicArn,
    ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}) },
  status: 'configured' }
}
