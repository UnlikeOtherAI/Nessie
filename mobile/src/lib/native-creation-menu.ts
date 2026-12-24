import type { NativeCreationAction } from './native-shell-layout'
import { mixColor } from './chrome-transition'
import { nativeReadableForeground } from './native-readable-foreground'

/**
 * Font Awesome 6 solid glyphs — the very ones the web create menu draws
 * (`CreateMenuTrigger`), so every badge reads at one size on every shell. The
 * Material set mixed a chunky folder with a hairline hash and a small robot.
 */
export type NativeCreationGlyph = 'folder-plus' | 'hashtag' | 'pen-nib' | 'robot' | 'ticket'

export type NativeCreationOption = {
  action: Exclude<NativeCreationAction, 'message'>
  icon: NativeCreationGlyph
}

/** One glyph size for every badge: the web menu's 16px in its 38px badge. */
export const NATIVE_CREATION_GLYPH_SIZE = 16

// The sheet's rows, in the order they are read. Message is deliberately not one
// of them: it is the morphing compose button the sheet grows out of, pinned to
// the bottom edge (`messageActionSlot`). Ticket follows Message in both menus,
// so here, where Message is the bottom edge, it is the row directly above it.
export const NATIVE_CREATION_OPTIONS: NativeCreationOption[] = [
  {
    action: 'project',
    icon: 'folder-plus',
  },
  {
    action: 'channel',
    icon: 'hashtag',
  },
  {
    action: 'website',
    icon: 'pen-nib',
  },
  {
    action: 'agent',
    icon: 'robot',
  },
  {
    action: 'ticket',
    icon: 'ticket',
  },
]

/** What only the admin knows: a ticket needs a project to put it in, a website a place among the team's documents. */
export type NativeCreationOffers = Record<'project' | 'ticket' | 'website', boolean>

/**
 * The rows this person is offered (`nessie:creation-options`). An admin that
 * never speaks of a ticket or a website predates the row and would ignore it,
 * so it stays hidden.
 */
export const visibleNativeCreationOptions = (offers: NativeCreationOffers): NativeCreationOption[] =>
  NATIVE_CREATION_OPTIONS.filter(({ action }) => !(action in offers) || offers[action as keyof NativeCreationOffers])

export type NativeCreationOptionColors = {
  glyph: string
  wash: string
  washOpacity: number
}

// Each row's badge washes a hue over the sheet surface and paints its glyph a
// darker shade of that hue — the same pairs and wash percentages as the web
// create menu's `.create-menu-icon-<kind>` rules in admin/src/styles.css.
// Message has no entry: it is the morphing compose button and keeps the theme
// accent.
export const NATIVE_CREATION_OPTION_COLORS: Record<
  NativeCreationOption['action'],
  NativeCreationOptionColors
> = {
  project: { glyph: '#a96400', wash: '#d98600', washOpacity: 0.19 },
  channel: { glyph: '#258143', wash: '#3ba55c', washOpacity: 0.19 },
  website: { glyph: '#0b7391', wash: '#0e8fb3', washOpacity: 0.18 },
  agent: { glyph: '#5b3ed6', wash: '#7a5af8', washOpacity: 0.18 },
  ticket: { glyph: '#b8285c', wash: '#e0457b', washOpacity: 0.18 },
}

/** Keep the authored glyph when it is readable over the badge's tinted fill. */
export const nativeCreationOptionColors = (
  action: NativeCreationOption['action'],
  palette: { monochrome: boolean; surface: string; text: string },
): NativeCreationOptionColors => {
  const colors = palette.monochrome
    ? { glyph: palette.text, wash: palette.text, washOpacity: 0.12 }
    : NATIVE_CREATION_OPTION_COLORS[action]
  const fill = mixColor(palette.surface, colors.wash, colors.washOpacity)
  return { ...colors, glyph: nativeReadableForeground(fill, colors.glyph, palette.text) }
}

export type NativeCreationSheetPalette = {
  mutedText: string
  surface: string
  text: string
}

/**
 * The sheet is glass laid over the navigation list, so it takes the list's own
 * colour and text colours — the admin reads them off the list itself, because
 * on a phone in focus mode the list is the paper surface while the chrome is
 * charcoal. An admin that predates the list palette never sends it; the chrome
 * palette it does send is the closest thing it offers.
 */
export const nativeCreationSheetPalette = (presentation: {
  chromeSurface: string
  listSurface: string | null
  listText: string | null
  listTextMuted: string | null
  phoneText: string
  phoneTextMuted: string
}): NativeCreationSheetPalette => ({
  mutedText: presentation.listTextMuted ?? presentation.phoneTextMuted,
  surface: presentation.listSurface ?? presentation.chromeSurface,
  text: presentation.listText ?? presentation.phoneText,
})

export const shouldDismissNativeCreationMenu = ({
  creationOpen,
  dismissVersion,
  previousDismissVersion,
}: {
  creationOpen: boolean
  dismissVersion: number
  previousDismissVersion: number
}): boolean => creationOpen && dismissVersion !== previousDismissVersion

/**
 * Where the creation control lives, in window coordinates. `left` and `right`
 * are the lane's insets from the window edges — a phone's lane is the whole
 * screen, an iPad's is its pinned list column — and `bottom` is the lane's
 * floor, before the control's own breathing room.
 */
export type NativeCreationLane = {
  bottom: number
  left: number
  right: number
}

export type NativeCreationMenuMetrics = {
  collapsedBottom: number
  collapsedRight: number
  expandedBottom: number
  expandedRight: number
  messageActionWidth: number
  sheetBottom: number
}

export const NATIVE_CREATION_ACTION_SIZE = 62

// The sheet's own padding, which is also what insets the morphed Message
// button from the sheet's edges once it has taken the sheet's bottom row.
const SHEET_PADDING = 8

// How far the collapsed compose circle floats above its lane's floor.
const COLLAPSED_LANE_GAP = 18

/**
 * How much of the lane's floor the collapsed control covers. The surface
 * beneath it reserves exactly this much, so its last row stays reachable
 * rather than sitting under a button that never moves.
 */
export const NATIVE_CREATION_LANE_CLEARANCE =
  COLLAPSED_LANE_GAP + NATIVE_CREATION_ACTION_SIZE + SHEET_PADDING

/**
 * The control's two resting shapes: a compose circle standing on the lane's
 * floor, and the Message row inside the sheet that grew out of it. Kept pure
 * so the phone lane and the iPad's list-column lane are checkable without a
 * renderer.
 */
export const nativeCreationMenuMetrics = (
  lane: NativeCreationLane,
  windowWidth: number,
): NativeCreationMenuMetrics => {
  const sheetBottom = lane.bottom + SHEET_PADDING
  return {
    collapsedBottom: lane.bottom + COLLAPSED_LANE_GAP,
    collapsedRight: lane.right + 6,
    expandedBottom: sheetBottom + SHEET_PADDING,
    expandedRight: lane.right + SHEET_PADDING,
    messageActionWidth: Math.max(
      NATIVE_CREATION_ACTION_SIZE,
      windowWidth - lane.left - lane.right - SHEET_PADDING * 2,
    ),
    sheetBottom,
  }
}
