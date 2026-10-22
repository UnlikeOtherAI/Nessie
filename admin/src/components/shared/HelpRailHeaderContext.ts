import { createContext, useContext } from 'react'

/** The page rail contributes its doorway to the owning screen header. */
export const HelpRailHeaderContext = createContext<(() => void) | null>(null)
export const useHelpRailHeader = () => useContext(HelpRailHeaderContext)
