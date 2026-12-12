import { useEffect, useRef, useState } from 'react'

/** The page's own colour at its top edge, and whether text over it should be light. */
export type FrameTint = { color: string; lightInk: boolean }

/** The chrome follows the page, not every frame: once a second is plenty. */
const SAMPLE_EVERY_MS = 900
const SAMPLE_WIDTH = 32
const SAMPLE_HEIGHT = 4
/** The top strip of the page — its header — is what the chrome sits against. */
const STRIP_FRACTION = 0.04

const median = (values: number[]): number => {
  const sorted = [...values].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)] ?? 0
}

/** WCAG relative luminance of an sRGB colour, 0–1. */
const luminance = (red: number, green: number, blue: number): number => {
  const channel = (value: number): number => {
    const scaled = value / 255
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
}

/** The median colour of the picture's top strip. */
const readTint = (image: HTMLImageElement): FrameTint | null => {
  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_WIDTH
  canvas.height = SAMPLE_HEIGHT
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null
  const stripHeight = Math.max(1, Math.round(image.naturalHeight * STRIP_FRACTION))
  context.drawImage(image, 0, 0, image.naturalWidth, stripHeight, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
  const { data } = context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
  const reds: number[] = []
  const greens: number[] = []
  const blues: number[] = []
  for (let index = 0; index < data.length; index += 4) {
    reds.push(data[index] ?? 0)
    greens.push(data[index + 1] ?? 0)
    blues.push(data[index + 2] ?? 0)
  }
  const [red, green, blue] = [median(reds), median(greens), median(blues)]
  return { color: `rgb(${red} ${green} ${blue})`, lightInk: luminance(red, green, blue) < 0.4 }
}

/**
 * The browser chrome takes the colour of the page it frames, as Kelpie's
 * does: the top strip of the latest picture is read on a tiny canvas and its
 * median colour becomes the chrome's background. The median, not the mean,
 * so a bright logo or a red button in the header does not tint the bar.
 *
 * Frames are Nessie's own data URLs, so the canvas is never tainted and no
 * pixel leaves this document.
 */
export const useFrameTint = (picture: string | null): FrameTint | null => {
  const [tint, setTint] = useState<FrameTint | null>(null)
  const sampledAt = useRef(Number.NEGATIVE_INFINITY)

  // At most once a second, and always the latest picture: a frame arriving
  // inside the second is sampled when the second is up, so the last page a
  // window settles on is never missed because it arrived early.
  useEffect(() => {
    if (!picture) return undefined
    let cancelled = false
    const sample = (): void => {
      sampledAt.current = performance.now()
      const image = new Image()
      image.onload = () => {
        if (cancelled || image.naturalWidth === 0) return
        const next = readTint(image)
        if (next) setTint((current) => current?.color === next.color ? current : next)
      }
      image.src = picture
    }
    const timer = window.setTimeout(sample, Math.max(0, sampledAt.current + SAMPLE_EVERY_MS - performance.now()))
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [picture])

  return tint
}
