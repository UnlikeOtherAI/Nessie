import type { IconName } from '../../../../admin/src/components/primitives/icons/registry'

/**
 * Names of the web's registry that the design system has nothing close to, so no list may send one: Android would
 * draw an empty lane. There are none now. `menu-column-icons.test.ts` keeps this exact.
 */
export const NAMES_WITHOUT_AN_ICON = [] as const satisfies readonly IconName[]

/** What a row of the app's own lists may ask for: every one of these is drawn on iOS and on Android. */
export type MenuIcon = Exclude<IconName, typeof NAMES_WITHOUT_AN_ICON[number]>
