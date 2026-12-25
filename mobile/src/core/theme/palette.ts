import type { UploadedTheme } from '@nessie/schemas/custom-theme'
import type { EvaluatedTheme } from '@nessie/schemas/organization-theme'
import { customThemeColour, customThemeNavigation } from '@nessie/schemas/custom-theme'
import {
  readNativeBackdrop, readNativeChatColors, readNativeChromeTheme,
} from '../../../../admin/src/lib/native-chrome-theme'
import type { FamilyPresentation } from '../../../../admin/src/navigation/family-sections'
import type { AppliedTheme } from '../../../../admin/src/providers/theme-resolution'
import type { ThemeMessage } from '../../lib/native-shell-message'
import palettes from './palettes.generated.json'

/** Custom properties by name, without their dashes, and `color-scheme`. */
type Layer = Readonly<Record<string, string>>

/** Everything that decides which colours the app draws. */
export type Look = {
  applied: AppliedTheme
  /** The uploaded theme `applied` names. */
  custom: UploadedTheme | null
  /** The palette the organisation made from its four colours. */
  organization: EvaluatedTheme | null
  /** One screen at a time, as on a phone. A list beside a screen has colours of its own. */
  single: boolean
  /** The device is in its dark appearance. */
  dark: boolean
  focus: boolean
  /** Nessie Family, as it looks for this person. */
  family: FamilyPresentation | null
}

const themes: Readonly<Record<string, Layer>> = palettes.themes
const navigations: Readonly<Record<string, Layer>> = palettes.navigation

const REFERENCE = /var\(--([\w-]+)\)/g

const valueIn = (layer: Layer, name: string): string =>
  (layer[name] ?? '').replace(REFERENCE, (_all, other: string) => valueIn(layer, other))

/** Rules on the document: a name in one of them may be another's, whichever came last. */
const onRoot = (...layers: Layer[]): Layer => {
  const all: Layer = Object.assign({}, ...layers)
  return Object.fromEntries(Object.keys(all).map(name => [name, valueIn(all, name)]))
}

/** Rules of a part of the page. What a rule borrows, it borrows from the document. */
const within = (root: Layer, layer: Layer): Layer => ({
  ...root,
  ...Object.fromEntries(Object.entries(layer).map(([name, value]) =>
    [name, value.replace(REFERENCE, (_all, other: string) => root[other] ?? '')])),
})

type Colours = UploadedTheme['manifest']['colors']
const uploaded = (appearance: string, colours: Colours): Layer => ({
  ...Object.fromEntries(Object.entries(colours).map(([name, value]) => [name, customThemeColour(value)])),
  'color-scheme': appearance,
})

const FAMILY_GROUND: Layer = { rail: 'var(--main)', sb: 'var(--main)' }

const documentOf = ({ applied, custom, dark, family, organization, single }: Look): Layer => {
  const layers: Layer[] = [palettes.root]
  if (custom) layers.push(uploaded(custom.manifest.appearance, custom.manifest.colors))
  else if (applied === 'organization' && organization) {
    layers.push({ ...organization.tokens, 'color-scheme': organization.colorScheme })
  } else if (applied === 'nebula') {
    // Classic is the document's own palette, and on a phone it follows the device.
    if (single && !family) layers.push(palettes.nebulaPhone, ...(dark ? [palettes.nebulaPhoneDark] : []))
  } else layers.push(themes[applied] ?? {})
  if (family) {
    // A child's pages stay light whatever the device is set to. The apps draw one ground from edge to
    // edge: their bars stand on the page, where the web has a column of another shade.
    layers.push(family === 'grown-up' && dark ? palettes.familyDark : palettes.family, FAMILY_GROUND)
  }
  return onRoot(...layers)
}

/** The colours around the work, where the theme has some of their own. */
const navigationOf = ({ applied, custom, family, focus, single }: Look): Layer | null => {
  if (family) return null
  if (focus) return palettes.focusChrome
  if (custom) {
    const { appearance, colors } = customThemeNavigation(custom.manifest)
    return uploaded(appearance, colors)
  }
  return applied === 'nebula' && single ? null : navigations[applied] ?? null
}

const styleOf = (layer: Layer) => ({
  colorScheme: layer['color-scheme'], getPropertyValue: (name: string): string => layer[name.slice(2)] ?? '',
})

/**
 * The colours of the whole app. The
 * layers are the ones of `admin/src/styles.css`, and the web's own reader picks
 * the colours out of them, so both draw a theme the same.
 */
export const themeMessage = (look: Look, platform: 'ios' | 'android'): ThemeMessage => {
  const root = documentOf(look)
  const focus = look.focus && look.family === null
  const around = navigationOf(look)
  const chrome = styleOf(around ? within(root, around) : root)
  const content = styleOf(focus ? within(root, palettes.focusContent) : root)
  // On a phone the list is the work surface while focus mode is on.
  const list = focus && look.single ? content : chrome
  return {
    ...readNativeChromeTheme(chrome, { fromPage: false }),
    listSurface: list.getPropertyValue('--sb'),
    listText: list.getPropertyValue('--tx'),
    listTextMuted: list.getPropertyValue('--tx2'),
    chatColors: readNativeChatColors(content, list),
    background: readNativeBackdrop({
      focusSurface: focus ? content.getPropertyValue('--main') : null,
      ipad: platform === 'ios' && !look.single, iosPhone: platform === 'ios' && look.single, palette: chrome,
    }),
  }
}
