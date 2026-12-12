/**
 * The zones a browser knows, for every time zone control in the admin: a
 * person's own (Settings › Profile, the Calendar), a team's default and a
 * machine's hours. One place, so they list and detect zones alike.
 */

/** The zone this device keeps time in; null when the browser cannot say. */
export const detectedTimeZone = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}

/** The zone this device keeps time in; UTC when the browser cannot say. */
export const deviceTimeZone = (): string => detectedTimeZone() ?? 'UTC'

/** Every zone this browser knows, with `current` first when it is not among them. */
export const supportedTimeZones = (current: string | null): string[] => {
  const supported = (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  return !current || supported.includes(current) ? supported : [current, ...supported]
}

/** A zone as a person reads it: `America/New_York` → `America/New York`. */
export const timeZoneLabel = (timeZone: string): string => timeZone.replace(/_/gu, ' ')
