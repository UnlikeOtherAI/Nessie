/** The speeds a person can choose, slowest first. */
export const mediaSpeeds = [0.5, 0.75, 1, 1.25, 1.5, 2]

const two = (value: number) => String(value).padStart(2, '0')

/** A length or a position as a clock: `0:07`, `12:05`, `1:02:03`. */
export function mediaTime(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(Math.trunc(seconds), 0) : 0
  const minutes = Math.floor(whole / 60) % 60
  const rest = two(whole % 60)
  return whole < 3600 ? `${minutes}:${rest}` : `${Math.floor(whole / 3600)}:${two(minutes)}:${rest}`
}

/** A position kept inside a recording. A length that is not known yet holds it at the start. */
export function mediaPosition(seconds: number, length: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(length) || length <= 0) return 0
  return Math.min(Math.max(seconds, 0), length)
}

/** The share of a recording already played, from 0 to 1. */
export function mediaFraction(position: number, length: number): number {
  return length > 0 ? mediaPosition(position, length) / length : 0
}

/** The position under a finger on a track of this width. */
export function mediaPositionAt(across: number, width: number, length: number): number {
  return width > 0 ? mediaPosition((across / width) * length, length) : 0
}

/** How far one step of a screen reader moves: five seconds, or a twentieth of a long recording. */
export function mediaStep(length: number): number {
  return Number.isFinite(length) ? Math.max(5, Math.round(length / 20)) : 5
}

/** `1.25×`, with the decimal mark of the person's language. */
export function mediaSpeedText(speed: number, locale?: string): string {
  return `${speed.toLocaleString(locale, { maximumFractionDigits: 2 })}×`
}
