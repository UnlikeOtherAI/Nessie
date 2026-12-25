/** The arithmetic behind the colour picker, the same as the web's (`@nessie/schemas`, colour.ts). */

/** Hue in degrees, saturation and lightness from 0 to 1. */
export type Hsl = { hue: number; saturation: number; lightness: number }

/** `#rgb` or `#rrggbb` as lower-case `#rrggbb`; null for anything else. The `#` may be left out. */
export function normaliseHex(value: string): string | null {
  const digits = value.trim().toLowerCase().replace(/^#/, '')
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/.test(digits)) return null
  return digits.length === 3 ? `#${[...digits].map((digit) => digit + digit).join('')}` : `#${digits}`
}

function channels(hex: string): [number, number, number] {
  const value = parseInt((normaliseHex(hex) ?? '#000000').slice(1), 16)
  return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255]
}

export function hslOfHex(hex: string): Hsl {
  const [red, green, blue] = channels(hex)
  const high = Math.max(red, green, blue)
  const low = Math.min(red, green, blue)
  const range = high - low
  const lightness = (high + low) / 2
  if (range <= 0) return { hue: 0, saturation: 0, lightness }
  const sixth =
    high === red
      ? ((green - blue) / range) % 6
      : high === green
        ? (blue - red) / range + 2
        : (red - green) / range + 4
  return {
    hue: (sixth * 60 + 360) % 360,
    saturation: Math.min(1, range / (1 - Math.abs(2 * lightness - 1))),
    lightness,
  }
}

export function hexOfHsl({ hue, saturation, lightness }: Hsl): string {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const part = (hue % 360) / 60
  const second = chroma * (1 - Math.abs((part % 2) - 1))
  const base = lightness - chroma / 2
  const turned: [number, number, number][] = [
    [chroma, second, 0], [second, chroma, 0], [0, chroma, second],
    [0, second, chroma], [second, 0, chroma], [chroma, 0, second],
  ]
  const rgb = turned[Math.min(5, Math.max(0, Math.floor(part)))] ?? [0, 0, 0]
  const hex = (value: number) =>
    Math.round(Math.min(1, Math.max(0, value + base)) * 255).toString(16).padStart(2, '0')
  return `#${rgb.map(hex).join('')}`
}

/** How far apart two colours are as text and its surface: 1 is none, 21 is black on white (WCAG). */
export function contrastRatio(first: string, second: string): number {
  const luminance = (hex: string) => {
    const [red, green, blue] = channels(hex).map((value) =>
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
    ) as [number, number, number]
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const one = luminance(first)
  const two = luminance(second)
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)
}
