import { useMemo, type ReactNode } from 'react'
import { applyPalette, builtInTheme, NessieThemeProvider, schemeForSurface } from '@nessie/mobile-ui'
import { chatText } from './strings'
import { workspaceTheme } from './workspace-theme'

export function ConversationTheme({ palette, children }: { palette: Record<string, string>; children: ReactNode }) {
  const theme = useMemo(() => {
    const p = workspaceTheme(palette)
    const content = applyPalette(builtInTheme(schemeForSurface(p.surface)).content, {
      surface: p.surface, surfaceRaised: p.controlSurface, surfacePressed: p.controlPressed, divider: p.divider,
      ink: p.ink, inkMuted: p.muted, inkSubtle: p.muted, accent: p.accent, accentSoft: p.selection, link: p.link,
      onAccent: p.onAccent, danger: p.danger, warning: p.warning, success: p.online, scrim: p.scrim,
    })
    const bar = applyPalette(builtInTheme(schemeForSurface(p.rail)).bar, {
      surface: p.rail, ink: p.railInk, inkMuted: p.railInk, link: p.railInk, surfacePressed: p.railPressed,
    })
    return { content, bar, navigation: bar }
  }, [palette])
  const t = (key: string) => chatText(palette, key)
  return <NessieThemeProvider theme={theme} strings={{
    retry: t('Try again'), loadMore: t('Load more'), loading: t('Loading'), cancel: t('Cancel'), done: t('Done'),
    close: t('Close'), back: t('Back'), clear: t('Clear'), search: t('Search'), more: t('More actions'),
    send: t('Send message'),
  }}>{children}</NessieThemeProvider>
}
