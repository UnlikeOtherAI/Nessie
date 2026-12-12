import { z } from 'zod'

/*
 * An agent's emails to the people who asked for them
 * (docs/standards/agent-email-subscribers.md). A person switches an agent's
 * emails on for themselves; the agent then mails a designed email to each of
 * them from its own address. These are the wire shapes of the person's switch
 * and the durable binding a queued subscriber email carries.
 */

/**
 * Why a person cannot switch an agent's emails on: the server has no email,
 * or the agent may not send them (nobody granted `email_subscribers_send`).
 */
export const AGENT_EMAIL_SUBSCRIPTION_UNAVAILABLE = ['email_unconfigured', 'not_granted'] as const
export const AgentEmailSubscriptionUnavailableSchema = z.enum(AGENT_EMAIL_SUBSCRIPTION_UNAVAILABLE)
export type AgentEmailSubscriptionUnavailable = z.infer<typeof AgentEmailSubscriptionUnavailableSchema>

/** One person's switch for one agent: `GET|PUT /api/v1/comms/agents/:agentId/email-subscription`. */
export const AgentEmailSubscriptionStateSchema = z.object({
  subscribed: z.boolean(),
  /** Null when the agent may send its emails; otherwise why the switch is off and cannot be turned on. */
  unavailable: AgentEmailSubscriptionUnavailableSchema.nullable(),
}).strict()
export type AgentEmailSubscriptionState = z.infer<typeof AgentEmailSubscriptionStateSchema>

export const UpdateAgentEmailSubscriptionBodySchema = z.object({ subscribed: z.boolean() }).strict()
export type UpdateAgentEmailSubscriptionBody = z.infer<typeof UpdateAgentEmailSubscriptionBodySchema>

/** The most subscriber emails one agent sends in a day: a loop never floods anybody. */
export const AGENT_SUBSCRIBER_EMAILS_PER_DAY = 3

/**
 * What a queued subscriber email carries in its `sendContext`, written by the
 * worker when it queues the email and checked again at the provider boundary:
 * whose switch it went out under and the one address it went to. Never a
 * model-authored value.
 */
export const SubscriberEmailBindingSchema = z.object({
  version: z.literal(1),
  /** One send to every subscriber shares this id; the daily limit counts sends, not copies. */
  sendId: z.string().uuid(),
  subscriptionId: z.string().uuid(),
  agentId: z.string().uuid(),
  userId: z.string().uuid(),
  /** Set when a person approved this send because the run read something a subscriber may not. */
  approvalId: z.string().uuid().nullable(),
}).strict()
export type SubscriberEmailBinding = z.infer<typeof SubscriberEmailBindingSchema>

/** A queued row's subscriber binding, or null for any other email. */
export const subscriberEmailBindingOf = (sendContext: unknown): SubscriberEmailBinding | null => {
  if (!sendContext || typeof sendContext !== 'object' || Array.isArray(sendContext)
    || !('subscriberEmail' in sendContext)) return null
  return SubscriberEmailBindingSchema.parse(sendContext.subscriberEmail)
}
