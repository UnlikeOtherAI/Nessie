import { ConfirmSubscriptionCommand, SNSClient } from '@aws-sdk/client-sns'
import {
  CreateWhatsAppMessageTemplateCommand,
  GetLinkedWhatsAppBusinessAccountPhoneNumberCommand,
  GetWhatsAppMessageTemplateCommand,
  SocialMessagingClient,
} from '@aws-sdk/client-socialmessaging'

import {
  readWhatsAppTemplateConfig,
  type WhatsAppTemplateClient,
  type WhatsAppTemplateConfig,
  type WhatsAppTemplateRuntime,
} from './client.js'

/** A template as the provider reads it back; only its standing is used. */
const templateStanding = (raw: string | undefined): { status: string; reason: string | null } => {
  const parsed = raw ? JSON.parse(raw) as { status?: unknown; rejected_reason?: unknown } : {}
  return {
    reason: typeof parsed.rejected_reason === 'string' ? parsed.rejected_reason : null,
    status: typeof parsed.status === 'string' ? parsed.status : '',
  }
}

/** The AWS End User Messaging Social client behind the port, built once where the routes are registered. */
export const createAwsWhatsAppTemplateClient = (config: WhatsAppTemplateConfig): WhatsAppTemplateClient => {
  const options = { region: config.region, ...(config.credentials ? { credentials: config.credentials } : {}) }
  const social = new SocialMessagingClient(options)
  return {
    accountFor: async (phoneNumberId) => {
      const answer = await social.send(new GetLinkedWhatsAppBusinessAccountPhoneNumberCommand({ id: phoneNumberId }))
      if (!answer.linkedWhatsAppBusinessAccountId) throw new Error('The number has no linked business account')
      return answer.linkedWhatsAppBusinessAccountId
    },
    confirmSubscription: async (token) => {
      const sns = new SNSClient(options)
      try {
        await sns.send(new ConfirmSubscriptionCommand({
          AuthenticateOnUnsubscribe: 'true', Token: token, TopicArn: config.topicArn,
        }))
      } finally { sns.destroy() }
    },
    create: async ({ accountId, definition }) => {
      const answer = await social.send(new CreateWhatsAppMessageTemplateCommand({
        id: accountId, templateDefinition: new TextEncoder().encode(JSON.stringify(definition)),
      }))
      if (!answer.metaTemplateId) throw new Error('The provider returned no template id')
      return { status: answer.templateStatus ?? null, templateId: answer.metaTemplateId }
    },
    read: async ({ accountId, templateId }) => templateStanding((await social.send(
      new GetWhatsAppMessageTemplateCommand({ id: accountId, metaTemplateId: templateId }))).template),
  }
}

/**
 * Read the WhatsApp configuration once, where the routes are registered.
 * Missing variables are logged by name and leave WhatsApp approval off.
 */
export const resolveWhatsAppTemplateRuntime = (
  env: Record<string, string | undefined>,
  log: { warn: (message: string) => void },
): WhatsAppTemplateRuntime | null => {
  const state = readWhatsAppTemplateConfig(env)
  if (state.status === 'partial') log.warn(`WhatsApp template approval is off: ${state.missing.join(', ')} missing`)
  return state.status === 'configured'
    ? { client: createAwsWhatsAppTemplateClient(state.config), topicArn: state.config.topicArn }
    : null
}
