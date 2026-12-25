import { withOpacity } from '../../lib/native-colour'

/** The colours of a screen React Native draws, by their role in it. What a palette leaves out has a stand-in. */
export function screenColours(palette: Record<string, string>) {
  const surface = palette.surface || palette.list || '#ffffff'
  const ink = palette.text || palette.ink || '#202124'
  const muted = palette.textMuted || palette.muted || ink
  const accent = palette.contentAccent || palette.accent || ink
  const rail = palette.rail || surface
  const railInk = palette.railInk || ink
  const link = palette.link || ink
  const divider = palette.divider || withOpacity(ink, 0.16)

  return {
    surface, ink, muted, accent, rail, railInk, link,
    onAccent: palette.contentOnAccent || palette.onAccent || surface,
    divider,
    // A bar of the page's own colour is ruled off like the page. A coloured one keeps the design system's line.
    railDivider: rail === surface ? divider : '',
    controlSurface: palette.controlSurface || surface,
    controlPressed: palette.controlPressed || withOpacity(ink, 0.12),
    railPressed: withOpacity(railInk, 0.16),
    selection: palette.contentSelection || withOpacity(accent, 0.15),
    warning: palette.warning || muted,
    online: palette.success || '#20a86b',
    // Left out, the design system's own red stays: a problem is never drawn in the colour of a link.
    danger: palette.danger ?? '',
    scrim: palette.scrim || 'rgba(0, 0, 0, 0.42)',
  }
}
