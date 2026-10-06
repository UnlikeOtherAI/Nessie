import type { IconName } from '../primitives/icons'

// What a page hands the help rail. A page writes its own words; the rail
// decides how a section looks, so every page's help reads the same way.

/** One line of a list such as "What agents can do": a mark and a sentence. */
export type HelpRailItem = { icon: IconName; text: string }

/** A product word and what it means, as a first-time reader would say it. */
export type HelpRailTerm = { meaning: string; term: string }

/** A heading and exactly one kind of body. */
export type HelpRailSection =
  | { heading: string; items: ReadonlyArray<HelpRailItem> }
  | { heading: string; paragraphs: ReadonlyArray<string> }
  | { glossary: ReadonlyArray<HelpRailTerm>; heading: string }

/** The longer guide the rail ends with, opened in a new tab. */
export type HelpRailGuide = { href: string; label: string }

export type HelpRailContent = {
  guide?: HelpRailGuide
  /**
   * Stable per page, never per record: it is where the fold is remembered, so
   * folding the rail on one page leaves it open on every other.
   */
  pageId: string
  sections: ReadonlyArray<HelpRailSection>
}

const STORAGE_PREFIX = 'nessie.help.'
const FOLDED = 'folded'

export const helpRailStorageKey = (pageId: string): string => `${STORAGE_PREFIX}${pageId}`

// The fold lives in this browser for now and moves to `User.preferences` once
// the preferences facade carries it, so it follows the person across devices.
// Storage can be missing or refuse a write (a private window, a full quota,
// blocked site data); the rail then simply opens, which is its default.

/** Whether the reader folded this page's rail; false when nothing is stored or storage is unreadable. */
export const readHelpFolded = (pageId: string): boolean => {
  try {
    return window.localStorage.getItem(helpRailStorageKey(pageId)) === FOLDED
  } catch {
    return false
  }
}

/** Remembers the fold; an open rail stores nothing, because open is the default. */
export const writeHelpFolded = (pageId: string, folded: boolean): void => {
  try {
    if (folded) window.localStorage.setItem(helpRailStorageKey(pageId), FOLDED)
    else window.localStorage.removeItem(helpRailStorageKey(pageId))
  } catch {
    // Unwritable storage only costs the memory of the fold, never the rail.
  }
}
