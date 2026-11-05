import { createContext, useContext, type ReactNode } from 'react'
import type { StoryCopy } from './copy'
import { storyCopyEnglish } from './copy-en'

// The scenes and their widgets read their words from here, so a language is
// one provider around the window and nothing is passed down by hand.

const StoryCopyContext = createContext<StoryCopy>(storyCopyEnglish)

export function StoryCopyProvider({ children, copy }: { children: ReactNode; copy: StoryCopy }) {
  return <StoryCopyContext.Provider value={copy}>{children}</StoryCopyContext.Provider>
}

export const useStoryCopy = () => useContext(StoryCopyContext)

/** `{{name}}` placeholders filled from `values`; anything unmatched is left visible. */
export const fillStory = (text: string, values: Record<string, string | number>): string =>
  text.replace(/{{\s*(\w+)\s*}}/g, (whole, name: string) => (name in values ? String(values[name]) : whole))
