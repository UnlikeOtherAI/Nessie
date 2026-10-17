import { z } from 'zod'

/**
 * Contact lists (docs/standards/comms-contact-lists.md): a team's named set of
 * the people in its CRM. A member is a CRM record id; the person is read live
 * from the CRM and never copied here.
 */
export const COMMS_CONTACT_LIST_LIMITS = {
  nameCharacters: 120,
  listsPerTeam: 200,
  membersPerRequest: 100,
} as const

export const CommsContactListNameSchema = z.string().trim().min(1).max(COMMS_CONTACT_LIST_LIMITS.nameCharacters)

export const CommsContactListSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** Members under the team's current CRM. */
  count: z.number().int().nonnegative(),
  /**
   * Whether a campaign to this list reaches only members whose marketing
   * consent is confirmed. A contact form's list is: people who write in have
   * not agreed to marketing. Lists a team makes or imports are not.
   */
  consentRequired: z.boolean().default(false),
  createdAt: z.string().datetime(),
}).strict()
export type CommsContactList = z.infer<typeof CommsContactListSchema>

export const CommsContactListsResponseSchema = z.object({
  lists: z.array(CommsContactListSchema).max(COMMS_CONTACT_LIST_LIMITS.listsPerTeam),
}).strict()
export type CommsContactListsResponse = z.infer<typeof CommsContactListsResponseSchema>

export const CommsContactListInputSchema = z.object({ name: CommsContactListNameSchema }).strict()
export type CommsContactListInput = z.infer<typeof CommsContactListInputSchema>

/** A body-less change still carries a JSON object, as every Clients mutation does. */
export const CommsContactListDeleteInputSchema = z.object({ delete: z.literal(true) }).strict()

/** CRM record ids in the team's CRM; nothing about the people rides along. */
export const CommsContactListMembersInputSchema = z.object({
  recordIds: z.array(z.string().min(1).max(200)).min(1).max(COMMS_CONTACT_LIST_LIMITS.membersPerRequest),
}).strict()
export type CommsContactListMembersInput = z.infer<typeof CommsContactListMembersInputSchema>

export const CommsContactListMembersResultSchema = z.object({
  /** How many of the named records the change applied to. */
  changed: z.number().int().nonnegative(),
  list: CommsContactListSchema,
}).strict()
export type CommsContactListMembersResult = z.infer<typeof CommsContactListMembersResultSchema>
