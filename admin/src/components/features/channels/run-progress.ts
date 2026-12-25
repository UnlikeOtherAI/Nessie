import { createContext, useContext } from 'react'

/**
 * One plain line about what a working agent is doing, from a surface that
 * shows the work itself: the design studio draws the page as it is written.
 * It stands in the thinking bubble in place of the thought process, which
 * still opens from there. Null where the surface has nothing better to say.
 */
export const RunProgressContext = createContext<string | null>(null)

export const useRunProgress = (): string | null => useContext(RunProgressContext)
