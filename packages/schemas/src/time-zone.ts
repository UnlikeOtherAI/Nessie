import { z } from 'zod'

/**
 * Where a person keeps time, and the zone a run with nobody in it keeps time
 * in: one key through the organisation → team → person cascade
 * (docs/standards/person-settings.md → "Time zone"). A person's own row wins;
 * a team's or an organisation's row is the default for people who have none
 * and for unattended runs; with no row at all the answer is UTC. A person's
 * working hours are wall-clock times in this zone, so the zone is held once.
 */
export const TIME_ZONE_SETTING_KEY = 'clock.timeZone'

/** What resolves when no level has set a zone. */
export const DEFAULT_TIME_ZONE = 'UTC'

/** True for a zone this runtime can keep time in (an IANA name such as Europe/Prague). */
export const isTimeZoneName = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/** A zone's canonical spelling (`europe/prague` → `Europe/Prague`), or null for no zone. */
export const canonicalTimeZone = (value: string): string | null => {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: value.trim() }).resolvedOptions().timeZone
  } catch {
    return null
  }
}

export const TimeZoneNameSchema = z.string().min(1).max(100).refine(isTimeZoneName, 'INVALID_TIME_ZONE')

/**
 * One level's zone. `followsDevice` marks a person's zone the admin took from
 * their device: it moves when that device's zone moves, until the person
 * picks one themselves. Only a person's own row may carry it.
 */
export const TimeZoneSettingSchema = z.object({
  timeZone: TimeZoneNameSchema,
  followsDevice: z.boolean().optional(),
}).strict()
export type TimeZoneSetting = z.infer<typeof TimeZoneSettingSchema>

/** A stored zone, or null when the row is empty or does not parse. */
export const parseTimeZoneSetting = (stored: unknown): TimeZoneSetting | null => {
  const parsed = TimeZoneSettingSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

/**
 * Why a write of the time zone is refused, or null when it may proceed (and
 * null for any other key). No level locks it: a zone says where somebody
 * keeps time, which nobody above them can decide.
 */
export const timeZoneSettingRefusal = (input: {
  key: string
  scope: 'organization' | 'team' | 'user'
  locked: boolean
  value: unknown
}): { reason: 'value'; message: string } | null => {
  if (input.key !== TIME_ZONE_SETTING_KEY) return null
  if (input.locked) return { reason: 'value', message: 'A time zone cannot be locked.' }
  if (input.value === null || input.value === undefined) return null
  const parsed = parseTimeZoneSetting(input.value)
  if (!parsed) return { reason: 'value', message: 'Choose a time zone from the list, such as Europe/Prague.' }
  if (parsed.followsDevice && input.scope !== 'user') {
    return { reason: 'value', message: 'Only a person’s own time zone follows their device.' }
  }
  return null
}

/** The zone that answers, with the level that set it: null when none did and UTC applies. */
export type ResolvedTimeZone = {
  timeZone: string
  setAtScope: 'organization' | 'team' | 'user' | null
  /** The person's own zone follows their device. */
  followsDevice: boolean
}

/**
 * The zone in force from the cascade's answer (`resolveScopedSetting`): its
 * value and the level that set it, or UTC when no level did.
 */
export const timeZoneInForce = (resolved: {
  value: unknown
  setAtScope: 'organization' | 'team' | 'user' | null
}): ResolvedTimeZone => {
  const setting = parseTimeZoneSetting(resolved.value)
  if (!setting || !resolved.setAtScope) return { timeZone: DEFAULT_TIME_ZONE, setAtScope: null, followsDevice: false }
  return {
    timeZone: setting.timeZone,
    setAtScope: resolved.setAtScope,
    followsDevice: resolved.setAtScope === 'user' && setting.followsDevice === true,
  }
}
