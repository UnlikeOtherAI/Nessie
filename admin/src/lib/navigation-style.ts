import type { UserPreferences } from '@nessie/schemas'

/**
 * Where an agent's conversations and a documents hierarchy are listed: in the
 * page (`classic`) or in the menu on the left (`tree`). One personal choice,
 * made in Appearance and stored on `User.preferences.navigationStyle`
 * (docs/plans/2026-09-29-navigation-style-preference.md).
 */
export type NavigationStyle = NonNullable<UserPreferences['navigationStyle']>

export const NAVIGATION_STYLES = ['classic', 'tree'] as const satisfies readonly NavigationStyle[]

export const isNavigationStyle = (value: string): value is NavigationStyle =>
  NAVIGATION_STYLES.some((style) => style === value)

/** What a person who has never chosen gets. */
export const DEFAULT_NAVIGATION_STYLE: NavigationStyle = 'classic'

/**
 * The style a preferences object stands for. Absent is Classic, and the
 * Finder tells absent from a saved Classic apart by reading the preference
 * itself (`resolveFinderDefaultView`), never through this.
 */
export const resolveNavigationStyle = (
  preferences: Pick<UserPreferences, 'navigationStyle'> | null | undefined,
): NavigationStyle => preferences?.navigationStyle ?? DEFAULT_NAVIGATION_STYLE
