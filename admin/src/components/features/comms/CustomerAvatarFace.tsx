import type { ReactNode } from 'react'

import type { CustomerAvatarFaceName } from './customer-avatar'

/*
 * The eight generated faces (dashboard.md §6): two eyes, a mouth and at most
 * one detail, drawn as dark lines in `currentColor` — the avatar ink token —
 * on a 32 × 32 grid shown from its middle 26, so they fill the tile at the
 * Inbox's 28 px as well as the panel's 36 px.
 */

const line = {
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  strokeWidth: 2,
}

const dot = (cx: number, cy: number, r = 1.9) => <circle cx={cx} cy={cy} fill="currentColor" r={r} />

const DOT_EYES = <>{dot(11.5, 14)}{dot(20.5, 14)}</>
const SMILE = <path d="M11.5 19.5 Q16 23.6 20.5 19.5" {...line} />

const FACES: Record<CustomerAvatarFaceName, ReactNode> = {
  smile: <>{DOT_EYES}{SMILE}</>,
  grin: (
    <>
      <path d="M9.5 14.6 Q11.5 11.8 13.5 14.6" {...line} />
      <path d="M18.5 14.6 Q20.5 11.8 22.5 14.6" {...line} />
      <path d="M11 18.8 H21 Q21 24.4 16 24.4 Q11 24.4 11 18.8 Z" fill="currentColor" />
    </>
  ),
  glasses: (
    <>
      <circle cx="11.2" cy="14.2" r="3.4" {...line} />
      <circle cx="20.8" cy="14.2" r="3.4" {...line} />
      <path d="M14.6 14 Q16 13.2 17.4 14" {...line} />
      {dot(11.2, 14.4, 1.2)}{dot(20.8, 14.4, 1.2)}
      <path d="M13 21 Q16 23.4 19 21" {...line} />
    </>
  ),
  fringe: (
    <>
      <path d="M6.5 11 Q9.5 6.6 12.8 10 Q16 6.6 19.2 10 Q22.5 6.6 25.5 11" {...line} />
      {dot(11.5, 15.2)}{dot(20.5, 15.2)}
      <path d="M12 20.5 Q16 24 20 20.5" {...line} />
    </>
  ),
  freckles: (
    <>
      {DOT_EYES}{SMILE}
      {dot(8.6, 18.2, 0.75)}{dot(10.6, 19.2, 0.75)}{dot(8.9, 20.4, 0.75)}
      {dot(23.4, 18.2, 0.75)}{dot(21.4, 19.2, 0.75)}{dot(23.1, 20.4, 0.75)}
    </>
  ),
  wink: (
    <>
      {dot(11.5, 14)}
      <path d="M18.4 14.4 Q20.5 12.2 22.6 14.4" {...line} />
      <path d="M12 20.2 Q16.5 23.2 20.6 19.2" {...line} />
    </>
  ),
  surprised: (
    <>
      <path d="M9 10.6 Q11.5 8.8 14 10.6" {...line} />
      <path d="M18 10.6 Q20.5 8.8 23 10.6" {...line} />
      {dot(11.5, 14.6)}{dot(20.5, 14.6)}
      <ellipse cx="16" cy="21.2" rx="2" ry="2.4" {...line} />
    </>
  ),
  calm: (
    <>
      <path d="M9.5 14 Q11.5 16.2 13.5 14" {...line} />
      <path d="M18.5 14 Q20.5 16.2 22.5 14" {...line} />
      <path d="M13.4 20.4 Q16 22.6 18.6 20.4" {...line} />
    </>
  ),
}

/** One generated face as inline SVG; decorative, since the tile carries the name. */
export const CustomerAvatarFace = ({ face }: { face: CustomerAvatarFaceName }) => (
  <svg aria-hidden="true" data-face={face} height="100%" viewBox="3 3 26 26" width="100%">
    {FACES[face]}
  </svg>
)
