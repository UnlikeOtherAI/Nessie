import { contrastRatio, rgbToHex } from '@nessie/schemas/colour'
import { parseRgb } from './webview-inject'

const toHex = (color: string) => {
  const rgb = parseRgb(color)
  if (!rgb) return null
  const [r, g, b] = rgb
  return rgbToHex({ r: r / 255, g: g / 255, b: b / 255 })
}

/** Keep the authored ink whenever it meets the same contrast floor as custom themes. */
export const nativeReadableForeground = (surface: string, preferred: string, fallback: string): string => {
  const hex = toHex(surface)
  if (!hex) return preferred
  for (const color of [preferred, fallback]) {
    const foreground = toHex(color)
    if (foreground && contrastRatio(hex, foreground) >= 4.5) return color
  }
  return contrastRatio(hex, '#ffffff') >= 4.5 ? '#ffffff' : '#000000'
}
