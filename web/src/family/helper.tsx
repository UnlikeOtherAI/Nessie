// The family's helpers, drawn as small loch creatures: one body, a colour and
// one accessory each, so a child tells them apart at a glance and a family can
// recognise "the maths one" before reading its name.

import type { ReactNode } from 'react'

export type HelperKey = 'nessie' | 'digit' | 'lingo' | 'atom' | 'sage' | 'coach' | 'basil' | 'tick' | 'clip'

type Look = {
  /** Body, spots and belly. */
  colours: [string, string, string]
  accessory: ReactNode
}

const ink = '#0b172a'

const glasses = (
  <g fill="rgba(255,255,255,0.35)" stroke={ink} strokeWidth="2.4">
    <circle cx="80" cy="31" r="8" />
    <circle cx="95.5" cy="31" r="8" />
  </g>
)

const beret = (
  <g fill={ink}>
    <path d="M66 20C70 8 100 6 106 18C100 24 76 26 66 20Z" />
    <circle cx="88" cy="9" r="3" />
  </g>
)

const chefHat = (
  <path
    d="M72 20h28v-8c6-2 6-12-2-12c-2-7-13-7-15-1c-8-2-12 9-5 12z"
    fill="#fff"
    stroke={ink}
    strokeWidth="2"
  />
)

const headphones = (
  <g>
    <path d="M68 30C68 8 104 8 104 30" fill="none" stroke={ink} strokeLinecap="round" strokeWidth="3.4" />
    <rect fill={ink} height="14" rx="4" width="8" x="63" y="26" />
    <rect fill={ink} height="14" rx="4" width="8" x="101" y="26" />
  </g>
)

const scholarCap = (
  <g fill={ink}>
    <path d="M62 16L86 6l24 10l-24 9z" />
    <path d="M104 17v10" fill="none" stroke={ink} strokeLinecap="round" strokeWidth="2.4" />
    <circle cx="104" cy="29" r="2.6" />
  </g>
)

const whistle = (
  <g>
    <path d="M74 50c6 5 18 5 24 0" fill="none" stroke={ink} strokeLinecap="round" strokeWidth="2.2" />
    <rect fill="#fff" height="8" rx="3" stroke={ink} strokeWidth="2" width="13" x="80" y="52" />
  </g>
)

const goggles = (
  <g>
    <path d="M67 31h38" stroke={ink} strokeWidth="3" />
    <rect fill="rgba(255,255,255,0.5)" height="13" rx="6" stroke={ink} strokeWidth="2.4" width="34" x="71" y="24.5" />
  </g>
)

const bowTie = (
  <g fill="#fff" stroke={ink} strokeLinejoin="round" strokeWidth="2">
    <path d="M70 52l10 5l-10 6z" />
    <path d="M90 52l-10 5l10 6z" />
  </g>
)

const looks: Record<HelperKey, Look> = {
  atom: { accessory: goggles, colours: ['#12b5cb', '#0c8ea0', '#c5f1f7'] },
  basil: { accessory: chefHat, colours: ['#fcc503', '#d9a700', '#fff0b0'] },
  clip: { accessory: bowTie, colours: ['#8a94a6', '#6a7385', '#e3e7ee'] },
  coach: { accessory: whistle, colours: ['#ff8a3d', '#e06a1c', '#ffdcc2'] },
  digit: { accessory: glasses, colours: ['#0266fa', '#0149b8', '#bcd8ff'] },
  lingo: { accessory: beret, colours: ['#ff2e8b', '#d11569', '#ffc6de'] },
  nessie: { accessory: null, colours: ['#06bc90', '#04966f', '#b6f5dd'] },
  sage: { accessory: scholarCap, colours: ['#a8643a', '#864a26', '#f1d6c2'] },
  tick: { accessory: headphones, colours: ['#7c5cff', '#5b3fe0', '#d9cfff'] },
}

/** One helper. Decorative: the name beside it is what a screen reader hears. */
export function Helper({ className, name, size = 96 }: { className?: string; name: HelperKey; size?: number }) {
  const { accessory, colours: [body, spots, belly] } = looks[name]
  return (
    <svg aria-hidden="true" className={className} height={size} viewBox="0 0 120 120" width={size}>
      <path d="M26 84C14 82 8 72 9 62" fill="none" stroke={body} strokeLinecap="round" strokeWidth="13" />
      <ellipse cx="54" cy="86" fill={body} rx="38" ry="23" />
      <path d="M74 82C80 66 78 52 82 40" fill="none" stroke={body} strokeLinecap="round" strokeWidth="22" />
      <ellipse cx="86" cy="34" fill={body} rx="20" ry="17" />
      <ellipse cx="56" cy="99" fill={belly} rx="24" ry="8" />
      <circle cx="40" cy="76" fill={spots} r="5" />
      <circle cx="54" cy="70" fill={spots} r="4" />
      <circle cx="30" cy="86" fill={spots} r="3" />
      <circle cx="97" cy="41" fill="#ff8fb8" opacity="0.75" r="4" />
      <circle cx="80" cy="31" fill="#fff" r="5.2" />
      <circle cx="94" cy="31" fill="#fff" r="5.2" />
      <circle cx="81.4" cy="31.6" fill={ink} r="2.6" />
      <circle cx="95.4" cy="31.6" fill={ink} r="2.6" />
      <path d="M82 41Q88 46 94 41" fill="none" stroke={ink} strokeLinecap="round" strokeWidth="2.2" />
      {accessory}
    </svg>
  )
}

/** The helper's body colour, for a name tag or a chat bubble that belongs to it. */
export const helperColour = (name: HelperKey) => looks[name].colours[0]
