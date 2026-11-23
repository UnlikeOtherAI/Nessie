import { createContext, useContext } from 'react'

export type BrowserFloat = {
  /** This device can put a browser in a window of its own. */
  available: boolean
  /** Sessions that are in a window of their own right now. */
  floating: ReadonlySet<string>
  /**
   * Put a browser in a window of its own, or bring its window forward.
   * Called from the press itself: a browser only opens a picture-in-picture
   * window for a person's gesture. False when no window could be made.
   */
  open: (sessionId: string, title: string) => Promise<boolean>
  /** Start loading the window's contents, so a press on the pop-out control finds them ready. */
  preload: () => void
}

/**
 * The browsers a person has popped out of the conversation. The shell owns
 * the provider (`layouts/admin-shell/BrowserFloatProvider.tsx`); outside it
 * there is no window to make, and the miniature draws no pop-out light.
 */
export const BrowserFloatContext = createContext<BrowserFloat>({
  available: false,
  floating: new Set(),
  open: async () => false,
  preload: () => undefined,
})

export const useBrowserFloat = (): BrowserFloat => useContext(BrowserFloatContext)
