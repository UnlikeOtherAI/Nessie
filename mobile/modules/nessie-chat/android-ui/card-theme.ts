import type { CardPalette } from './card-model'

/** Older publishers supply the list colors and accent. Resolve those only when a role is missing. */
export function cardTheme(palette: CardPalette) {
  const surface = palette.surface || palette.list || '#fff'
  const text = palette.text || palette.ink || '#242424'
  const textMuted = palette.textMuted || palette.muted || text
  const controlSurface = palette.controlSurface || surface
  const controlPressed = palette.controlPressed || controlSurface
  return {
    ...palette,
    surface, text, textMuted, controlSurface, controlPressed,
    divider: palette.divider || textMuted,
    link: palette.link || palette.accent || text,
    danger: palette.danger || text,
    warning: palette.warning || text,
    scrim: palette.scrim || 'rgba(0, 0, 0, 0.44)',
    contentSelection: palette.contentSelection || controlPressed,
    contentAccent: palette.contentAccent || palette.accent || palette.link || text,
    contentOnAccent: palette.contentOnAccent || palette.onAccent || surface,
  }
}

export type CardTheme = CardPalette & ReturnType<typeof cardTheme>
export type CardSemanticColor = 'danger' | 'warning' | 'link'

export function cardButtonColors(palette: CardTheme, {
  disabled, selected, primary, semantic,
}: { disabled?: boolean; selected?: boolean; primary?: boolean; semantic?: CardSemanticColor }) {
  const filled = primary && !disabled
  const borderColor = selected ? palette.link : filled ? palette.contentAccent : palette.divider
  const color = disabled ? palette.textMuted : filled ? palette.contentOnAccent
    : semantic ? palette[semantic] : palette.text
  const descriptionColor = filled ? palette.contentOnAccent : palette.textMuted
  const backgroundColor = filled ? palette.contentAccent
    : selected ? palette.contentSelection : palette.controlSurface
  const pressedBackgroundColor = filled || disabled ? backgroundColor : palette.controlPressed
  return { borderColor, color, descriptionColor, backgroundColor, pressedBackgroundColor }
}
