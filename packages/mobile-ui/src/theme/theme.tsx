import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { IconName } from './icons.generated'
import { defaultStrings } from './strings'
import type { NessieStrings } from './strings'
import { scaleType } from './text-scale'
import type { TypeRole } from './text-scale'
import { themes, typeScale } from './tokens.generated'
import type { Palette, TextStyleName, Theme } from './tokens.generated'

/** Where a view is drawn. Each scope has its own palette, so a dark menu can sit beside a light page. */
export type NessieScopeName = 'content' | 'navigation' | 'bar'

export { defaultStrings, formatPage } from './strings'
export type { NessieStrings } from './strings'

/** What a status means. Components map a tone to a palette's colours; a screen never picks the colours itself. */
export type NessieTone = 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger'

export const nessieTones: readonly NessieTone[] = ['neutral', 'accent', 'info', 'success', 'warning', 'danger']

/** The fill that carries the tone: a dot, a bar, a filled button. */
export function toneFill(palette: Palette, tone: NessieTone): string {
  if (tone === 'neutral') return palette.inkSubtle
  return palette[tone]
}

/** The tint behind toned text: a pill, a notice. */
export function toneSoft(palette: Palette, tone: NessieTone): string {
  if (tone === 'neutral') return palette.surfaceRaised
  return palette[`${tone}Soft`]
}

/** Text in the tone, readable on `toneSoft` and on the surface. */
export function toneText(palette: Palette, tone: NessieTone): string {
  if (tone === 'neutral') return palette.inkMuted
  if (tone === 'accent') return palette.link
  return palette[`${tone}Text`]
}

export function toneIcon(tone: NessieTone): IconName {
  if (tone === 'success') return 'checkCircle'
  if (tone === 'warning') return 'warning'
  if (tone === 'danger') return 'error'
  return 'info'
}

type ThemeContextValue = {
  theme: Theme
  scope: NessieScopeName
  palette: Palette
  strings: NessieStrings
  type: Readonly<Record<TextStyleName, TypeRole>>
  /** The surface of the screen a view sits on, so a section knows what it has to stand out from. */
  screenSurface: 'plain' | 'grouped'
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: themes.light,
  scope: 'content',
  palette: themes.light.content,
  strings: defaultStrings,
  type: typeScale,
  screenSurface: 'plain',
})

/**
 * Gives everything inside it a theme and the host's words, starting in the work-surface scope.
 * `textScale` is on top of the device's size; 1 follows the device alone.
 */
export function NessieThemeProvider(props: {
  theme: Theme
  strings?: Partial<NessieStrings>
  textScale?: number
  children: ReactNode
}) {
  const { theme, strings, textScale = 1, children } = props
  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      scope: 'content',
      palette: theme.content,
      strings: { ...defaultStrings, ...strings },
      type: scaleType(typeScale, textScale),
      screenSurface: 'plain',
    }),
    [theme, strings, textScale],
  )
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

/** Draws everything inside it with another scope's palette. */
export function NessieScope(props: { scope: NessieScopeName; children: ReactNode }) {
  const parent = useContext(ThemeContext)
  const value = useMemo<ThemeContextValue>(
    () => ({ ...parent, scope: props.scope, palette: parent.theme[props.scope] }),
    [parent, props.scope],
  )
  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>
}

/** Internal: a filled shape draws what is inside it in colours that read on the fill. */
export function NessiePaletteProvider(props: { palette: Palette; children: ReactNode }) {
  const parent = useContext(ThemeContext)
  const value = useMemo<ThemeContextValue>(() => ({ ...parent, palette: props.palette }), [parent, props.palette])
  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>
}

/** Internal: `NessieScreen` tells its content which surface it is on. */
export function NessieScreenSurfaceProvider(props: { surface: 'plain' | 'grouped'; children: ReactNode }) {
  const parent = useContext(ThemeContext)
  const value = useMemo<ThemeContextValue>(
    () => ({ ...parent, screenSurface: props.surface }),
    [parent, props.surface],
  )
  return <ThemeContext.Provider value={value}>{props.children}</ThemeContext.Provider>
}

/** The theme in force. Components read `useNessiePalette`; a screen reads this only to switch scope. */
export const useNessieTheme = (): Theme => useContext(ThemeContext).theme
/** The palette of the scope this view is drawn in. */
export const useNessiePalette = (): Palette => useContext(ThemeContext).palette
export const useNessieScope = (): NessieScopeName => useContext(ThemeContext).scope
export const useNessieStrings = (): NessieStrings => useContext(ThemeContext).strings
/** Internal: the type roles at the size in force, for the few views that cannot be a `NessieText`. */
export const useNessieType = (): Readonly<Record<TextStyleName, TypeRole>> => useContext(ThemeContext).type
export const useNessieScreenSurface = (): 'plain' | 'grouped' => useContext(ThemeContext).screenSurface

/** The built-in theme for a system appearance. */
export function builtInTheme(scheme: 'light' | 'dark' | null | undefined): Theme {
  return scheme === 'dark' ? themes.dark : themes.light
}
