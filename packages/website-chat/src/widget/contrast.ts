/*
 * The contrast rule. The mark, the pill's label, the send button and the
 * visitor's own messages all sit on the accent, and white on a yellow or a
 * mint is unreadable. WCAG relative luminance decides: over 0.55 the text
 * flips to the near-black the rest of the widget uses.
 */

export const TEXT_ON_DARK_ACCENT = '#ffffff'
export const TEXT_ON_LIGHT_ACCENT = '#0b172a'
export const LUMINANCE_FLIP = 0.55

export type Rgb = { r: number; g: number; b: number }

/** Reads the one spelling the schema stores: lowercase `#rrggbb` (uppercase is tolerated here). */
export const parseHex = (hex: string): Rgb => {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`not a #rrggbb colour: ${hex}`)
  const value = Number.parseInt(hex.slice(1), 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

const linear = (channel: number): number => {
  const c = channel / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

export const relativeLuminance = (hex: string): number => {
  const { r, g, b } = parseHex(hex)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** White on a dark accent, near-black on a light one. */
export const textOnAccent = (accent: string): string =>
  relativeLuminance(accent) > LUMINANCE_FLIP ? TEXT_ON_LIGHT_ACCENT : TEXT_ON_DARK_ACCENT

/** The accent at an opacity, for the focus ring. */
export const withAlpha = (hex: string, alpha: number): string => {
  const { r, g, b } = parseHex(hex)
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
