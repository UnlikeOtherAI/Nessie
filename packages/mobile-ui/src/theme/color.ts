import type { ColorRole, Palette } from './tokens.generated'

export type Rgba = { r: number; g: number; b: number; a: number }

/** Red, green, blue (0–255) and alpha of `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` or `rgba()`; null otherwise. */
export function parseColor(css: string): Rgba | null {
  const text = css.trim()
  if (text.startsWith('#')) {
    const raw = text.slice(1)
    const hex = raw.length <= 4 ? [...raw].map((char) => char + char).join('') : raw
    if (!/^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(hex)) return null
    const part = (at: number) => parseInt(hex.slice(at, at + 2), 16)
    return { r: part(0), g: part(2), b: part(4), a: hex.length === 8 ? part(6) / 255 : 1 }
  }
  const match = /^rgba?\(([^)]+)\)$/.exec(text)
  const numbers = match?.[1]?.split(',').map((value) => Number(value.trim()))
  if (!numbers || numbers.length < 3 || numbers.some(Number.isNaN)) return null
  const [r = 0, g = 0, b = 0, a = 1] = numbers
  return { r, g, b, a }
}

/** Whether a surface of this colour needs light ink (`dark`) or dark ink (`light`). */
export function schemeForSurface(css: string): 'light' | 'dark' | null {
  const color = parseColor(css)
  if (!color) return null
  const linear = (value: number) => {
    const unit = value / 255
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b)
  return luminance > 0.179 ? 'light' : 'dark'
}

/**
 * A copy of a palette with some roles replaced by a host's CSS colours. A value that is not a colour
 * changes nothing. A new `surface` also decides whether system controls draw light or dark.
 */
export function applyPalette(palette: Palette, css: Partial<Record<ColorRole, string>>): Palette {
  const copy: Palette = { ...palette }
  for (const [role, value] of Object.entries(css) as [ColorRole, string | undefined][]) {
    if (!value || !parseColor(value)) continue
    copy[role] = value
    if (role === 'surface') copy.scheme = schemeForSurface(value) ?? copy.scheme
  }
  return copy
}

/** The same colour at another opacity, for a shadow or a scrim drawn from a palette colour. */
export function withAlpha(css: string, alpha: number): string {
  const color = parseColor(css)
  return color ? `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})` : css
}
