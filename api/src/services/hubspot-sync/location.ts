import { z } from 'zod'
import { HubSpotSyncError } from './protocol.js'

export const LOCATION_PARTS = ['line1', 'line2', 'city', 'region', 'country', 'postal', 'lat', 'lng'] as const
const Location = z
  .object({
    line1: z.string().max(200).optional(),
    line2: z.string().max(200).optional(),
    city: z.string().max(120).optional(),
    region: z.string().max(120).optional(),
    country: z
      .string()
      .regex(/^[A-Za-z]{2}$/)
      .optional(),
    postal: z.string().max(32).optional(),
    lat: z.number().finite().min(-90).max(90).optional(),
    lng: z.number().finite().min(-180).max(180).optional(),
  })
  .strict()
export const locationValue = (value: unknown): z.infer<typeof Location> => {
  const parsed = Location.safeParse(value)
  if (!parsed.success) throw new HubSpotSyncError('FIELD_MAPPING_INVALID')
  return { ...parsed.data, ...(parsed.data.country ? { country: parsed.data.country.toUpperCase() } : {}) }
}
