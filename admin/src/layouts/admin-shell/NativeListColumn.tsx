import type { ReactNode } from 'react'

/**
 * The section's list when the installed shell draws the list column itself
 * (navigation/native-stack.ts). The list stays mounted, so it keeps publishing
 * its rows and answering the shell's presses (useNativeCatalogue), and is laid
 * out beside the window instead of in it: a second copy of the column the
 * shell already shows would only take the detail's room.
 */
export const NativeListColumn = ({ children }: { children: ReactNode }) => (
  <div className="resizable-sidebar fixed-sidebar native-list-column" data-nessie-native-list-column="">
    {children}
  </div>
)
