import { withOpacity } from '../../../src/lib/ipad-native-chrome'

export function workspaceTheme(palette: Record<string, string>) {
  const surface = palette.surface || palette.list || '#ffffff'
  const ink = palette.text || palette.ink || '#202124'
  const muted = palette.textMuted || palette.muted || ink
  const accent = palette.contentAccent || palette.accent || ink
  const rail = palette.rail || surface
  const railInk = palette.railInk || ink
  const link = palette.link || ink

  return {
    surface, ink, muted, accent, rail, railInk, link,
    onAccent: palette.contentOnAccent || palette.onAccent || surface,
    divider: palette.divider || withOpacity(ink, 0.16),
    controlSurface: palette.controlSurface || surface,
    controlPressed: palette.controlPressed || withOpacity(ink, 0.12),
    railPressed: withOpacity(railInk, 0.16),
    selection: palette.contentSelection || withOpacity(accent, 0.15),
    warning: palette.warning || muted,
    online: palette.success || '#20a86b',
    danger: palette.danger || link,
    scrim: palette.scrim || 'rgba(0, 0, 0, 0.42)',
  }
}
