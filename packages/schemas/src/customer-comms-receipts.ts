import { z } from 'zod'

/*
 * Delivery and read receipts in Clients (docs/standards/clients-meta-channels.md,
 * "Receipts"). `deliveryState` is the send's own outcome — `sent` is the
 * provider accepting it, and every send path settles on it. What the provider
 * reports afterwards is two instants beside it, each set once and never
 * cleared, so a receipt can never move a reply backwards and adds no new
 * state a send path has to learn.
 */

export const CommsDeliveryStateSchema = z.enum(['pending', 'dispatching', 'sent', 'delivery_unknown', 'failed'])
export type CommsDeliveryState = z.infer<typeof CommsDeliveryStateSchema>

/** A reply's progress: the send's outcome and, once it was sent, what the provider reported. */
export const CommsLatestDeliverySchema = z.object({
  deliveryState: CommsDeliveryStateSchema.nullable(),
  /** The provider reported it reached the customer. Never set for email, which gives no receipt. */
  deliveredAt: z.string().datetime().nullable(),
  /** The customer opened it, where the network tells (Messenger, Instagram, and SMS providers that report it). */
  readAt: z.string().datetime().nullable(),
})
export type CommsLatestDelivery = z.infer<typeof CommsLatestDeliverySchema>

/**
 * A person has the conversation open and sees this customer message, the
 * newest the reader shows. Where the network supports it, the customer is
 * told their messages were seen — once for each batch of messages.
 */
export const CommsMarkSeenInputSchema = z.object({ messageId: z.string().uuid() }).strict()
export type CommsMarkSeenInput = z.infer<typeof CommsMarkSeenInputSchema>

/** `marked`: the provider was told. Every other answer is a quiet no: nothing to tell, or nobody to tell it. */
export const CommsMarkSeenResponseSchema = z.object({
  marked: z.boolean(),
}).strict()
export type CommsMarkSeenResponse = z.infer<typeof CommsMarkSeenResponseSchema>
