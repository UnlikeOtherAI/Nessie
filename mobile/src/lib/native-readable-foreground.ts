import { contrastRatio, rgbToHex } from '@nessie/schemas/colour'
import { parseRgb } from './webview-inject'

const toHex = (color: string, surface?: readonly number[]) => {
  const rgb = parseRgb(color)
  if (!rgb) return null
  const [red, green, blue, alpha] = rgb
  const [r, g, b] = surface && alpha < 1
    ? [red, green, blue].map((channel, i) => channel * alpha + surface[i] * (1 - alpha))
    : [red, green, blue]
  return rgbToHex({ r: r / 255, g: g / 255, b: b / 255 })
}

/** Keep the authored ink whenever it meets the same contrast floor as custom themes. */
export const nativeReadableForeground = (surface: string, preferred: string, fallback: string): string => {
  const hex = toHex(surface)
  const background = parseRgb(surface)
  if (!hex || !background) return preferred
  for (const color of [preferred, fallback]) {
    const foreground = toHex(color, background)
    if (foreground && contrastRatio(hex, foreground) >= 4.5) return color
  }
  return contrastRatio(hex, '#ffffff') >= 4.5 ? '#ffffff' : '#000000'
}
