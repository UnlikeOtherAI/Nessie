import { isSignInTheme, type SignInTheme, type Theme } from '../lib/theme-storage'

/**
 * Which theme is in force, and why
 * (docs/done/2026-09-05-organisation-custom-theme.md §5.1).
 *
 * Pure, and tested directly as a table in `admin/test/theme-resolution.test.ts`:
 * this is the whole meaning of "the organisation's theme is the default", and
 * a rule this small is worth being able to read in one place.
 */

/** A theme id that names a `[data-theme]` block — what gets written to the DOM. */
export type AppliedTheme = Exclude<Theme, 'system'>

export type ThemeResolutionInput = {
  localChoice: Theme | null
  organizationHasTheme: boolean
  serverChoice: Theme | undefined
  signedIn: boolean
  systemDark: boolean
  defaultChoice?: Theme
  availableCustomThemes?: readonly string[]
}

export type ThemeResolution = {
  /** What the picker shows as selected. */
  applied: AppliedTheme
  /** What `data-theme` is set to. */
  choice: Theme
}

export const DEFAULT_THEME: AppliedTheme = 'nessie'

/**
 * What the identity service's own sign-in page wears. An organisation's or an
 * uploaded palette has no counterpart there, so it gets the built-in of the
 * same appearance: the pair `system` already uses.
 */
export const signInThemeOf = (applied: AppliedTheme, appearance: 'dark' | 'light' | undefined): SignInTheme =>
  isSignInTheme(applied) ? applied : appearance === 'light' ? 'daylight' : 'midnight'

export const resolveThemeChoice = (input: ThemeResolutionInput): ThemeResolution => {
  // Signed out there is no account to ask, and a server value from a previous
  // session must not outlive it.
  const local = input.localChoice?.startsWith('custom:') || input.localChoice === 'team-default'
    ? null : input.localChoice
  const explicit = input.signedIn ? input.serverChoice ?? local : input.localChoice
  // Only an explicit choice beats the organisation's palette. A person who has
  // never opened the picker is the person the default exists for.
  const inherited = input.defaultChoice ?? (input.organizationHasTheme ? 'organization' : DEFAULT_THEME)
  const choice: Theme = explicit === 'team-default' || explicit === undefined || explicit === null
    ? inherited : explicit

  if (choice.startsWith('custom:') && !input.availableCustomThemes?.includes(choice)) {
    return resolveThemeChoice({ ...input, localChoice: null, serverChoice: undefined,
      defaultChoice: inherited.startsWith('custom:') && !input.availableCustomThemes?.includes(inherited)
        ? DEFAULT_THEME : inherited })
  }

  if (choice === 'system') {
    // System follows the OS between the two built-ins. It does not
    // substitute the organisation palette when the OS mode happens to match its
    // appearance — that person asked for their OS's mode.
    return { applied: input.systemDark ? 'midnight' : 'daylight', choice }
  }
  if (choice === 'organization') {
    // The stored choice is kept even where it cannot render — in an
    // organisation with no palette, or after one is removed — so it comes back
    // to them if a palette returns.
    return { applied: input.organizationHasTheme ? 'organization' : DEFAULT_THEME, choice }
  }
  return { applied: choice, choice }
}
