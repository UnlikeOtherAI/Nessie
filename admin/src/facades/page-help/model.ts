/**
 * One page's written help as plain words. The web rail (`components/shared/PageHelpPassages.tsx`) and the
 * Help sheet of the native apps (`mobile/src/core/services/page-help.ts`) draw the same value, so a page
 * explains itself in the same words everywhere.
 */
export type PageHelp = { passages: HelpPassage[]; guide?: string }

/** Drawn in this order. A sentence may name a control in `<strong>`. */
export type HelpPassage = {
  title: string
  text?: string[]
  /** What it can do, one line each. `icon` is a name both design systems have. */
  points?: { icon: HelpIcon; text: string }[]
  steps?: string[]
  after?: string[]
  terms?: { term: string; meaning: string }[]
}

export type HelpIcon = 'apps' | 'code' | 'eye' | 'folder' | 'pencilLine' | 'play'

/** Reads one entry of one namespace, in the language on screen. */
export type HelpText = (key: string, values?: Record<string, string | number>) => string
