import type { z } from 'zod'

import {
  FORM_OF_ADDRESS_MAX_LENGTH,
  FORM_OF_ADDRESS_SETTING_KEY,
  FormOfAddressSchema,
  PERSON_COLOUR_SETTING_KEY,
  PERSON_COLOURS,
  PersonColourSchema,
} from './person-settings.js'
import { FIRST_RUN_SETTING_KEY, FirstRunProgressSchema } from './person-first-run.js'
import { DISMISSED_NOTICES_SETTING_KEY, DismissedNoticesSchema } from './person-notices.js'
import { CALENDAR_VISIBILITY_SETTING_KEY, CalendarVisibilitySchema } from './team-calendar.js'
import { TIME_OFF_MAX_ENTRIES, TIME_OFF_SETTING_KEY, TimeOffSchema } from './time-off.js'
import { WORKING_HOURS_SETTING_KEY, WorkingWeekSchema } from './working-hours.js'

/**
 * Settings that exist only at the person's own level: no organisation or team
 * row, no lock, and only a value its schema accepts (or null, to clear it).
 * The writer (`writeScopedSetting`) and the route (`PUT /api/v1/workflows/settings/scoped/:key`)
 * both refuse anything else; each reader reads the personal rows alone.
 */
const PERSONAL_ONLY_SETTINGS: Record<string, { schema: z.ZodType<unknown>; personal: string; invalid: string }> = {
  [CALENDAR_VISIBILITY_SETTING_KEY]: {
    schema: CalendarVisibilitySchema,
    personal: 'What others see of your calendar is your own choice.',
    invalid: 'Choose guests, everything, only busy, or nothing.',
  },
  [WORKING_HOURS_SETTING_KEY]: {
    // The week alone: the hours are in the person's own time zone (`clock.timeZone`).
    schema: WorkingWeekSchema,
    personal: 'Your working hours are your own to set.',
    invalid: 'For each day you work, give a start and a later end.',
  },
  [TIME_OFF_SETTING_KEY]: {
    schema: TimeOffSchema,
    personal: 'Your time off is your own to set.',
    invalid: `Give up to ${TIME_OFF_MAX_ENTRIES} stretches, each ending after it starts.`,
  },
  [PERSON_COLOUR_SETTING_KEY]: {
    schema: PersonColourSchema,
    personal: 'Your colour is your own choice.',
    invalid: `Choose one of ${PERSON_COLOURS.join(', ')}.`,
  },
  [FORM_OF_ADDRESS_SETTING_KEY]: {
    schema: FormOfAddressSchema,
    personal: 'What agents call you is your own choice.',
    invalid: `Use one line of up to ${FORM_OF_ADDRESS_MAX_LENGTH} characters.`,
  },
  [FIRST_RUN_SETTING_KEY]: {
    schema: FirstRunProgressSchema,
    personal: 'Where you are in setting up is your own.',
    invalid: 'Name each step with a short word, as done or later.',
  },
  [DISMISSED_NOTICES_SETTING_KEY]: {
    schema: DismissedNoticesSchema,
    personal: 'The notices you have dismissed are your own.',
    invalid: 'Name each notice with a short word.',
  },
}

export const isPersonalOnlySettingKey = (key: string): boolean =>
  Object.prototype.hasOwnProperty.call(PERSONAL_ONLY_SETTINGS, key)

/**
 * Why a write of a personal-only key is refused, or null when it may proceed.
 * `scope` refuses an organisation or team row and a lock; `value` refuses
 * anything the key's schema does not accept. Null for any other key.
 */
export const personalOnlySettingRefusal = (input: {
  key: string
  scope: 'organization' | 'team' | 'user'
  locked: boolean
  value: unknown
}): { reason: 'scope' | 'value'; message: string } | null => {
  const entry = isPersonalOnlySettingKey(input.key) ? PERSONAL_ONLY_SETTINGS[input.key] : undefined
  if (!entry) return null
  if (input.scope !== 'user' || input.locked) return { reason: 'scope', message: entry.personal }
  if (input.value !== null && input.value !== undefined && !entry.schema.safeParse(input.value).success) {
    return { reason: 'value', message: entry.invalid }
  }
  return null
}
