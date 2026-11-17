import { z } from 'zod'

/**
 * A person's own choices about how they appear and are spoken to. Both are
 * personal-only settings (`personal-only-settings.ts`).
 * See docs/standards/person-settings.md.
 */

/** The colour that stands for a person wherever their team shows several people side by side. */
export const PERSON_COLOUR_SETTING_KEY = 'person.colour'

/** The closed palette, in the order it is offered. Each is a `--person-<name>` token in the admin. */
export const PERSON_COLOURS = ['orange', 'blue', 'green', 'violet', 'pink', 'sun'] as const
export const PersonColourSchema = z.enum(PERSON_COLOURS)
export type PersonColour = z.infer<typeof PersonColourSchema>

/** A stored colour, or null when none was chosen or the row does not parse. */
export const parsePersonColour = (stored: unknown): PersonColour | null => {
  const parsed = PersonColourSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}

/** What every agent working for the person calls them ("Tom", "Mrs Carter"). */
export const FORM_OF_ADDRESS_SETTING_KEY = 'person.formOfAddress'
export const FORM_OF_ADDRESS_MAX_LENGTH = 60

// One line of the person's own words: no surrounding space and no control
// characters, so it can never open a second line in the prompt it joins.
const CONTROL_CHARACTERS = /[\p{Cc}\p{Zl}\p{Zp}]/u
export const FormOfAddressSchema = z.string()
  .min(1)
  .max(FORM_OF_ADDRESS_MAX_LENGTH)
  .refine((value) => value === value.trim(), 'Remove the spaces around it.')
  .refine((value) => !CONTROL_CHARACTERS.test(value), 'Use one line of ordinary text.')

/** A stored form of address, or null when none was set or the row does not parse. */
export const parseFormOfAddress = (stored: unknown): string | null => {
  const parsed = FormOfAddressSchema.safeParse(stored)
  return parsed.success ? parsed.data : null
}
