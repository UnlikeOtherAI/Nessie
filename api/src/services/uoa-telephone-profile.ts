import { z } from 'zod'
import {
  createUoaBillingSubjectBody, invalidUoaBillingResponse, type UoaBillingClient,
} from './uoa-billing-client.js'

const E164 = z.string().regex(/^\+[1-9][0-9]{6,14}$/)
const Profile = z.object({ phone: z.object({
  number: E164.nullable(), pendingNumber: E164.nullable(),
  verifiedAt: z.string().datetime().nullable(), visibility: z.enum(['private', 'team']),
}).nullable() }).strict()
const Challenge = z.object({
  challengeId: z.string().uuid(), expiresAt: z.string().datetime(),
  delivery: z.object({ number: E164, code: z.string().regex(/^[0-9]{6}$/) }).strict(),
}).strict()

export type TelephoneProfile = z.infer<typeof Profile>
export type TelephoneChallenge = z.infer<typeof Challenge>

/** UOA owns the personal number and its verification state. No local profile copy is written. */
export const uoaTelephoneProfile = (client: UoaBillingClient) => {
  const subject = createUoaBillingSubjectBody(client.subject)
  const request = (action: string, extra: Record<string, unknown> = {}) =>
    client.post(`/apps/v1/nessie/phone-profile/${action}`, { ...subject, ...extra })
  const profile = async (action: string, extra: Record<string, unknown> = {}) => {
    const parsed = Profile.safeParse(await request(action, extra))
    if (!parsed.success) return invalidUoaBillingResponse('an invalid telephone profile')
    return parsed.data
  }
  return {
    read: () => profile('read'),
    set: (number: string) => profile('set', { number: E164.parse(number) }),
    start: async (number: string): Promise<TelephoneChallenge> => {
      const canonical = E164.parse(number)
      const parsed = Challenge.safeParse(await request('start', { number: canonical }))
      if (!parsed.success || parsed.data.delivery.number !== canonical
        || Date.parse(parsed.data.expiresAt) <= Date.now()) {
        return invalidUoaBillingResponse('an invalid telephone challenge')
      }
      return parsed.data
    },
    verify: (challengeId: string, code: string) => profile('verify', {
      challengeId: z.string().uuid().parse(challengeId),
      code: z.string().regex(/^[0-9]{6}$/).parse(code),
    }),
    remove: () => profile('remove'),
    visibility: (value: 'private' | 'team') => profile('visibility', {
      visibility: z.enum(['private', 'team']).parse(value),
    }),
  }
}
