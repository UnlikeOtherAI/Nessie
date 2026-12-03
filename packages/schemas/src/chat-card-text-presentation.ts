import { z } from 'zod'

const label = z.string().trim().min(1).max(140)
const text = z.string().trim().min(1).max(800)

/**
 * A server-authored message may include this display-only projection in
 * metadata.cardTextPresentation. It travels under the message's normal
 * disclosure rules. Components an older client cannot render may use it to
 * expose their visible words and field values independently of widget type.
 * Producers must omit unresolved bindings, undisplayed data-model values,
 * destinations, action arguments and fields with stricter viewer access.
 */
export const ChatCardTextPresentationSchema = z.object({
  version: z.literal(1),
  cards: z.array(z.object({
    title: label,
    lines: z.array(text).max(6).optional(),
    fields: z.array(z.object({
      label,
      value: z.union([text, z.number().finite(), z.boolean()]),
    }).strict()).max(8).optional(),
  }).strict()).min(1).max(4),
}).strict()

export type ChatCardTextPresentation = z.infer<typeof ChatCardTextPresentationSchema>
