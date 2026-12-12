import {
  FORM_OF_ADDRESS_SETTING_KEY,
  PERSON_COLOUR_SETTING_KEY,
  parseFormOfAddress,
  parsePersonColour,
  type PersonColour,
} from '@nessie/schemas'

import { readPersonalSettingRows, type SettingReader } from './personal-setting-rows.js'

/**
 * The colour each of these people chose in one organisation, their own
 * personal-level row only. A person who chose none, or whose row does not
 * parse, is absent: the surface falls back to its own rotation. The caller
 * passes only people the reader may already see side by side (the selected
 * team's roster). See docs/standards/person-settings.md.
 */
export const readPersonColours = async (
  db: SettingReader,
  input: { organizationId: string; userIds: readonly string[] },
): Promise<Map<string, PersonColour>> => {
  const stored = await readPersonalSettingRows(db, { ...input, key: PERSON_COLOUR_SETTING_KEY })
  const colours = new Map<string, PersonColour>()
  for (const [userId, value] of stored) {
    const colour = parsePersonColour(value)
    if (colour) colours.set(userId, colour)
  }
  return colours
}

/**
 * What a person asked agents to call them in one organisation, or null. Their
 * own personal-level row only; the text is theirs and is never interpreted.
 */
export const readFormOfAddress = async (
  db: SettingReader,
  input: { organizationId: string; userId: string },
): Promise<string | null> => {
  const stored = await readPersonalSettingRows(db, {
    organizationId: input.organizationId, key: FORM_OF_ADDRESS_SETTING_KEY, userIds: [input.userId],
  })
  return parseFormOfAddress(stored.get(input.userId))
}
