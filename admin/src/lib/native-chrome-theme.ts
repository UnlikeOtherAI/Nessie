/** What this file needs of `NativeShellInfo`. The apps read it too, and have no page to describe. */
type ShellForm = { platform?: string | undefined; formFactor?: string | undefined }

/**
 * The palette the native shell draws its own chrome with, read off the page
 * (docs/navigation/native-shell.md, "`theme` and `bg`").
 *
 * The native shell hides the page's top bar and rail and draws its own, so the
 * colours must reach it over the bridge. They are read from an empty element
 * rendered inside `.admin-frame` with the class below: `styles.css` lists that
 * element in every rule that gives the chrome its own palette (a theme's chrome
 * scope, focus mode), so a theme whose chrome differs from its work surface
 * reaches the native header by CSS alone. Where no rule re-scopes the chrome,
 * the element inherits the root tokens, which is the palette the shell read
 * before the page published one.
 *
 * Pure, so the mapping is testable without a WebView.
 */

export const NATIVE_CHROME_PALETTE_CLASS = 'native-chrome-palette'
export const NATIVE_CHROME_PALETTE_SELECTOR = `.admin-frame > .${NATIVE_CHROME_PALETTE_CLASS}`
export const NATIVE_CONTENT_PALETTE_CLASS = 'native-content-palette'
export const NATIVE_CONTENT_PALETTE_SELECTOR = `.admin-frame > .${NATIVE_CONTENT_PALETTE_CLASS}`

type PaletteStyle = {
  colorScheme?: string
  getPropertyValue: (name: string) => string
}

/**
 * The shell's existing `theme` message, so installed builds accept it.
 * `chromeSource: 'page'` tells a build that knows it that the page has already
 * resolved focus mode, so the shell must not apply its own focus palette.
 */
export type NativeChromeThemeMessage = {
  background?: string
  chatColors?: Record<string, string>
  accent: string
  accentStrong: string
  chromeSource?: 'page'
  headerSurface: string
  headerText: string
  inactive: string
  /** The navigation list under the creation control; see `readNativeListPalette`. */
  listSurface?: string
  listText?: string
  listTextMuted?: string
  onAccent: string
  scheme: string
  surface: string
  text: string
  textMuted: string
  type: 'theme'
}

const token = (style: PaletteStyle, name: string): string => style.getPropertyValue(name).trim()

/** Read the work surface separately from the header. Custom themes can use dark navigation with light pages. */
export function readNativeChatColors(content: PaletteStyle, navigation: PaletteStyle) {
  return {
    surface: token(content, '--main'), text: token(content, '--tx'), textMuted: token(content, '--tx2'),
    divider: token(content, '--line'), controlSurface: token(content, '--overlay-weak'),
    controlPressed: token(content, '--overlay-strong'), scrim: token(content, '--scrim'),
    link: token(content, '--lnk') || token(content, '--accent-strong'),
    danger: token(content, '--danger-text'), warning: token(content, '--warning-text'),
    contentAccent: token(content, '--accent'), contentOnAccent: token(content, '--on-accent'),
    contentSelection: token(content, '--accent-soft'), selection: token(navigation, '--accent-soft'),
    navDanger: token(navigation, '--danger-text'), navWarning: token(navigation, '--warning-text'),
    navDivider: token(navigation, '--line'), navControlSurface: token(navigation, '--overlay-weak'),
    navControlPressed: token(navigation, '--overlay-strong'),
    // The fills the web paints presence and unread marks with, not its text colours: a person is
    // online in `--success`, away in `--warning`, and a local agent's computer that does not
    // answer is `--danger`. A list reads the navigation scope, a conversation the work surface.
    success: token(content, '--success'), warningFill: token(content, '--warning'),
    dangerFill: token(content, '--danger'), navSuccess: token(navigation, '--success'),
    navWarningFill: token(navigation, '--warning'), navDangerFill: token(navigation, '--danger'),
    navDangerSoft: token(navigation, '--danger-soft'), navMuted: token(navigation, '--muted'),
  }
}

/**
 * `fromPage: false` is the hand-back when the shell unmounts: the document's
 * own palette, without the marker, so the shell treats it as a root read again.
 */
export const readNativeChromeTheme = (
  palette: PaletteStyle,
  { fromPage = true }: { fromPage?: boolean } = {},
): NativeChromeThemeMessage => {
  const message: NativeChromeThemeMessage = {
    accent: token(palette, '--accent'),
    accentStrong: token(palette, '--accent-strong'),
    headerSurface: token(palette, '--rail'),
    headerText: token(palette, '--tx'),
    inactive: token(palette, '--tx3'),
    onAccent: token(palette, '--on-accent'),
    scheme: palette.colorScheme ?? '',
    surface: token(palette, '--panel'),
    text: token(palette, '--tx'),
    textMuted: token(palette, '--tx2'),
    type: 'theme',
  }
  return fromPage ? { ...message, chromeSource: 'page' } : message
}

/**
 * The list the native creation control floats over: the channels list on a
 * phone's Channels root, and the pinned channels column on an iPad.
 */
export const NATIVE_LIST_SURFACE_SELECTOR = '.admin-sidebar-nav'

/**
 * Asks the chrome publisher to read the list again: the list can mount after
 * the palette was last posted (a tab change on a phone), and nothing the
 * publisher observes changes when it does.
 */
export const NATIVE_LIST_SURFACE_EVENT = 'nessie:native-list-surface'

type NativeListPalette = Required<Pick<NativeChromeThemeMessage, 'listSurface' | 'listText' | 'listTextMuted'>>

/**
 * The colours of that list, read off the list itself rather than the chrome
 * probe, because the list is not always painted from the chrome palette: on a
 * phone in focus mode it is the paper work surface while the chrome stays
 * charcoal. The creation sheet is glass laid over the list, so it is tinted
 * with the list's own colour and writes in the list's own text colours. Null
 * when the list is not on the page or has no background of its own.
 */
export const readNativeListPalette = (
  list: PaletteStyle & { backgroundColor: string },
): NativeListPalette | null =>
  isTransparentColour(list.backgroundColor)
    ? null
    : {
        listSurface: list.backgroundColor,
        listText: token(list, '--tx'),
        listTextMuted: token(list, '--tx2'),
      }

export const isIosPhoneShell = (info: ShellForm | null): boolean =>
  info?.platform === 'ios' && (info.formFactor === 'phone' || info.formFactor === 'large-phone-landscape')

export const isIpadShell = (info: ShellForm | null): boolean =>
  info?.platform === 'ios' && info.formFactor === 'ipad'

/**
 * The colour behind the WebView (the iPad status strip, overscroll, load).
 * Outside focus it is the chrome's `--rail` (the token the page body is
 * painted with), or the chrome's `--main` on an iPhone, where the injected CSS
 * paints the body with `--main` instead. These are the chrome's values, not the
 * body's: under a theme with its own chrome scope the body's are the work
 * surface, and the backdrop belongs with the native chrome drawn over it.
 *
 * Focus mode keeps the work surface there — except on an iPad, which is the one
 * form factor where the backdrop is not merely *behind* the WebView. There the
 * shell insets the page and draws its toolbar in the band above it
 * (`IpadNativeChrome`'s layer has no background of its own), so the backdrop is
 * the top bar. Handing it focus mode's white work surface left the toolbar's
 * dark pills floating on a white band while the sidebar beside them stayed
 * charcoal. An iPhone is unaffected either way: `NativePhoneHeader` paints the
 * whole strip with `headerSurface`, so no backdrop shows through.
 */
export const readNativeBackdrop = ({
  focusSurface,
  ipad,
  iosPhone,
  palette,
}: {
  focusSurface: string | null
  ipad: boolean
  iosPhone: boolean
  palette: PaletteStyle
}): string => (ipad ? token(palette, '--rail') : focusSurface ?? token(palette, iosPhone ? '--main' : '--rail'))

export const isTransparentColour = (colour: string): boolean => {
  if (!colour || colour === 'transparent') return true
  const parts = colour.replace(/[^0-9.,]/g, '').split(',')
  return parts.length >= 4 && Number.parseFloat(parts[3] ?? '1') === 0
}
