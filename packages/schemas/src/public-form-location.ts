import { z } from 'zod'

/**
 * Roughly where a contact form submission or a newsletter signup came from
 * (docs/standards/public-form-location.md): what the sender's address looks up
 * to in a city database. It is approximate, it never holds coordinates or
 * anything finer than a city. Every part null is a place that could not be
 * told; a null location is a form that did not record one. The address itself
 * is kept only by a form whose own `recordIpAddress` is on, as long as the row.
 */

/** A signup's location is cleared this long after the signup; a submission goes with its own after a year. */
export const PUBLIC_FORM_LOCATION_KEPT_DAYS = 365

const PlaceNameSchema = z.string().min(1).max(200).nullable()

export const PublicFormLocationSchema = z.object({
  city: PlaceNameSchema,
  /** ISO 3166-1 alpha-2. */
  country: z.string().regex(/^[A-Z]{2}$/).nullable(),
  region: PlaceNameSchema,
}).strict()
export type PublicFormLocation = z.infer<typeof PublicFormLocationSchema>

export const PUBLIC_FORM_LOCATION_UNKNOWN: PublicFormLocation =
  Object.freeze({ city: null, country: null, region: null })

/** Whom a page that shows a location credits, as the database's licence (CC BY 4.0) asks. */
export const PUBLIC_FORM_LOCATION_CREDIT = { label: 'IP Geolocation by DB-IP', url: 'https://db-ip.com' } as const
