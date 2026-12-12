import { z } from 'zod'

import { defineLinkType, EntityCardSchema, EntityRefSchema, ObjectKindSchema } from './entity-ref.js'

/**
 * The wire contract of `relatedEntities`: "what is connected to this thing"
 * (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md).
 *
 * A seed is one reference. Each group asked for is one admitted query by the
 * link's owner, answering at most `limit` admitted cards plus `more` when a
 * further admitted row exists. There are no counts anywhere: a count costs a
 * second query per group and is the easiest place for a hidden row to show.
 */
export const ENTITY_RELATED_LIMIT_DEFAULT = 8
export const ENTITY_RELATED_LIMIT_MAX = 25
/** A group is named `<kind>.<relation>`, from the end it is read: `document.tickets`. */
export const ENTITY_GROUP_ID_PATTERN = /^[a-z_]+\.[a-z_]{1,40}$/

const linksParameter = z.string().max(400).transform((value, context) => {
  const links = [...new Set(value.split(',').map((link) => link.trim()).filter(Boolean))]
  if (links.length === 0 || links.some((link) => !ENTITY_GROUP_ID_PATTERN.test(link))) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: 'Name groups as <kind>.<relation>' })
    return z.NEVER
  }
  return links
})

/**
 * `GET /api/v1/messaging/related?kind=&id=&links=&limit=&cursor=`. `links` names the groups
 * asked for, and defaults to every group this surface offers for the seed's
 * kind. A cursor continues exactly one group.
 */
export const EntityRelatedQuerySchema = z.object({
  kind: ObjectKindSchema,
  id: z.string().min(1).max(512),
  links: linksParameter.optional(),
  limit: z.coerce.number().int().min(1).max(ENTITY_RELATED_LIMIT_MAX).optional(),
  cursor: z.string().min(1).max(2000).optional(),
}).strict().superRefine((value, context) => {
  if (value.cursor && value.links?.length !== 1) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['cursor'], message: 'A cursor continues exactly one group' })
  }
})
export type EntityRelatedQuery = z.infer<typeof EntityRelatedQuerySchema>

const group = z.string().regex(ENTITY_GROUP_ID_PATTERN)
const labelKey = z.string().max(120)

/**
 * One group's answer for this viewer. `more` is true only when a further
 * admitted row exists.
 *
 * - `found`: admitted cards, best first.
 * - `empty`: read to the end, and nothing was admitted.
 * - `unavailable`: the service that owns this group did not answer in time or
 *   all. It says nothing about any row, and a hidden row can never cause it.
 * - `not_offered`: a section this link needs is off for the viewer's team.
 */
export const RelatedGroupSchema = z.discriminatedUnion('state', [
  z.object({
    group,
    state: z.literal('found'),
    labelKey,
    cards: z.array(EntityCardSchema).max(ENTITY_RELATED_LIMIT_MAX),
    more: z.boolean(),
    /** Continues this group for this viewer; null when nothing more is admitted. */
    next: z.string().nullable(),
  }).strict(),
  z.object({ group, state: z.literal('empty'), labelKey }).strict(),
  z.object({ group, state: z.literal('unavailable') }).strict(),
  z.object({ group, state: z.literal('not_offered'), reason: z.literal('section_disabled') }).strict(),
])
export type RelatedGroup = z.infer<typeof RelatedGroupSchema>

export const EntityRelatedResponseSchema = z.object({
  seed: EntityRefSchema,
  /** One entry per group asked for, in the order asked. */
  groups: z.array(RelatedGroupSchema),
}).strict()
export type EntityRelatedResponse = z.infer<typeof EntityRelatedResponseSchema>

/**
 * The links this surface offers, each declared once and read from each end by
 * its owner's reader. The keys belong to the admin's `related` namespace. A
 * link that is neither local nor ticket-centred must fit this same shape
 * before the surface grows: see docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md.
 */

/** A ticket's linked Documents, read from the document end. Owner: the ticket–document link. */
export const TICKET_DOCUMENT_LINK = defineLinkType({
  id: 'ticket.documents', labelKey: 'groups.ticket.documents', source: 'join', from: 'ticket', to: 'document',
  inverse: { id: 'document.tickets', labelKey: 'groups.document.tickets' },
})

/** A customer's tickets, through the Clients conversations of the contacts linked to the record. Owner: Clients. */
export const CUSTOMER_TICKET_LINK = defineLinkType({
  id: 'crm_record.tickets', labelKey: 'groups.crm_record.tickets', source: 'join', from: 'crm_record', to: 'ticket',
  inverse: { id: 'ticket.customers', labelKey: 'groups.ticket.customers' },
})

/** A message that presents a ticket, projected in the message's own write. Owner: messages. */
export const MESSAGE_PRESENTS_LINK = defineLinkType({
  id: 'message.presents', labelKey: 'groups.message.presents', source: 'content', from: 'message', to: 'ticket',
  inverse: { id: 'ticket.presented_in', labelKey: 'groups.ticket.presented_in' },
})

/** Every link type declared by the ontology surface, held against MCP skill links by D12. */
export const ENTITY_LINK_TYPES = [
  TICKET_DOCUMENT_LINK,
  CUSTOMER_TICKET_LINK,
  MESSAGE_PRESENTS_LINK,
] as const
