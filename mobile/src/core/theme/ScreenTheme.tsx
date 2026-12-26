import { useMemo, type ReactNode } from 'react'
import { applyPalette, builtInTheme, NessieThemeProvider, schemeForSurface } from '@nessie/mobile-ui/shell'
import type { NativeLocale } from '../../i18n/native'
import { navigationCopy } from '../navigation/copy'
import { screenColours } from './screen-colours'

/** The person's own text size, on top of the device's: the web's 14 and 18 points to its 16. */
const TEXT_SCALES: Readonly<Record<string, number>> = { small: 0.875, large: 1.125 }

type Props = { palette: Record<string, string>; locale: NativeLocale; children: ReactNode }

/** Colours, text size and words of the design system, for the few screens the core draws in React Native. */
export function ScreenTheme({ palette, locale, children }: Props) {
  const theme = useMemo(() => {
    const p = screenColours(palette)
    const content = applyPalette(builtInTheme(schemeForSurface(p.surface)).content, {
      surface: p.surface, surfaceRaised: p.controlSurface, surfacePressed: p.controlPressed, divider: p.divider,
      ink: p.ink, inkMuted: p.muted, inkSubtle: p.muted, accent: p.accent, accentSoft: p.selection, link: p.link,
      onAccent: p.onAccent, danger: p.danger, warning: p.warning, success: p.online, scrim: p.scrim,
    })
    const bar = applyPalette(builtInTheme(schemeForSurface(p.rail)).bar, {
      surface: p.rail, ink: p.railInk, inkMuted: p.railInk, link: p.railInk, surfacePressed: p.railPressed,
      divider: p.railDivider,
    })
    return { content, bar, navigation: bar }
  }, [palette])
  return (
    <NessieThemeProvider theme={theme} textScale={TEXT_SCALES[palette.textSize ?? ''] ?? 1}
      strings={navigationCopy(locale).controls}>
      {children}
    </NessieThemeProvider>
  )
}
